"""Enrutador modular HTTP, cabeceras de seguridad y servidor seguro de archivos estaticos."""

from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler
import json
import mimetypes
from pathlib import Path
import re
from urllib.parse import parse_qs, unquote, urlparse

from server import config
from server.security import auth
from server.utils.validation import AppError

PUBLIC_API_PATHS = {"/api/auth/status", "/api/auth/login", "/api/auth/logout"}

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Content-Security-Policy": (
        "default-src 'self'; "
        "script-src 'self'; "
        "style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data:; "
        "font-src 'self'; "
        "connect-src 'self'; "
        "frame-ancestors 'none'; "
        "base-uri 'self';"
    ),
}

mimetypes.add_type("application/javascript; charset=utf-8", ".js")
mimetypes.add_type("text/css; charset=utf-8", ".css")
mimetypes.add_type("image/svg+xml", ".svg")


@dataclass
class Request:
    method: str
    path: str
    query: dict[str, str]
    params: dict[str, str]
    body: dict | None
    headers: dict[str, str]
    client_ip: str
    user: dict | None = None


@dataclass
class Response:
    status: int = 200
    body: bytes = b""
    content_type: str = "application/json; charset=utf-8"
    headers: dict[str, str] = field(default_factory=dict)

    @classmethod
    def json(cls, data, status: int = 200, headers: dict[str, str] | None = None) -> "Response":
        payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
        hdrs = {"Cache-Control": "no-store"}
        if headers:
            hdrs.update(headers)
        return cls(status=status, body=payload, content_type="application/json; charset=utf-8", headers=hdrs)

    @classmethod
    def binary(cls, data: bytes, content_type: str, filename: str) -> "Response":
        return cls(
            status=200,
            body=data,
            content_type=content_type,
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"',
                "Cache-Control": "no-store",
            },
        )


class Router:
    """Enrutador ligero con soporte para parametros :id."""

    def __init__(self):
        self._routes: list[tuple[str, re.Pattern, callable]] = []

    def add(self, method: str, pattern: str, handler: callable) -> None:
        regex_str = re.sub(r":([a-zA-Z_][a-zA-Z0-9_]*)", r"(?P<\1>[^/]+)", pattern)
        compiled = re.compile(f"^{regex_str}$")
        self._routes.append((method.upper(), compiled, handler))

    def get(self, pattern: str, handler: callable) -> None:
        self.add("GET", pattern, handler)

    def post(self, pattern: str, handler: callable) -> None:
        self.add("POST", pattern, handler)

    def put(self, pattern: str, handler: callable) -> None:
        self.add("PUT", pattern, handler)

    def delete(self, pattern: str, handler: callable) -> None:
        self.add("DELETE", pattern, handler)

    def match(self, method: str, path: str):
        m = method.upper()
        for r_method, regex, handler in self._routes:
            if r_method != m:
                continue
            matched = regex.match(path)
            if matched:
                return handler, matched.groupdict()
        return None, {}


def create_http_handler(router: Router):
    """Genera una clase BaseHTTPRequestHandler conectada al Router."""

    class CarteraHTTPHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format, *args):
            # Registro limpio sin ruido excesivo
            pass

        def _send_response(self, resp: Response) -> None:
            self.send_response(resp.status)
            self.send_header("Content-Type", resp.content_type)
            self.send_header("Content-Length", str(len(resp.body)))
            for k, v in SECURITY_HEADERS.items():
                self.send_header(k, v)
            for k, v in resp.headers.items():
                self.send_header(k, v)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(resp.body)

        def _read_json_body(self) -> dict | None:
            length_hdr = self.headers.get("Content-Length")
            if not length_hdr:
                return {}
            try:
                length = int(length_hdr)
            except ValueError:
                raise AppError("Cabecera Content-Length invalida.", status_code=400)
            if length < 0 or length > config.MAX_BODY_BYTES:
                raise AppError("La peticion excede el tamano maximo permitido.", status_code=413)
            if length == 0:
                return {}
            raw = self.rfile.read(length)
            try:
                parsed = json.loads(raw.decode("utf-8"))
            except Exception:
                raise AppError("El cuerpo JSON no es valido.", status_code=400)
            if not isinstance(parsed, dict):
                raise AppError("Se esperaba un objeto JSON.", status_code=400)
            return parsed

        def _serve_static(self, req_path: str) -> Response:
            clean = unquote(req_path).lstrip("/")
            if not clean:
                clean = "index.html"

            public_root = config.PUBLIC_DIR.resolve()
            candidate = (public_root / clean).resolve()

            # Prevencion estricta de Path Traversal
            try:
                candidate.relative_to(public_root)
            except ValueError:
                return Response.json({"error": "Acceso denegado."}, status=403)

            if not candidate.is_file():
                # Fallback SPA solo para rutas sin extension
                if "." not in Path(clean).name:
                    candidate = public_root / "index.html"
                else:
                    return Response.json({"error": "Archivo no encontrado."}, status=404)

            content_type, _ = mimetypes.guess_type(str(candidate))
            if not content_type:
                content_type = "application/octet-stream"
            elif content_type.startswith("text/") and "charset" not in content_type:
                content_type += "; charset=utf-8"

            return Response(
                status=200,
                body=candidate.read_bytes(),
                content_type=content_type,
                headers={"Cache-Control": "no-cache"},
            )

        def _dispatch(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            raw_qs = parse_qs(parsed.query, keep_blank_values=False)
            query = {k: v[0] for k, v in raw_qs.items()}

            if not path.startswith("/api/"):
                if self.command not in ("GET", "HEAD"):
                    self._send_response(Response.json({"error": "Metodo no permitido."}, status=405))
                    return
                self._send_response(self._serve_static(path))
                return

            # Proteccion de sesion y resolucion del usuario actual con su rol
            current_user = auth.get_session_user(self.headers.get("Cookie"))
            if path not in PUBLIC_API_PATHS and not current_user:
                self._send_response(
                    Response.json(
                        {"error": "Sesion bloqueada. Inicia sesion para continuar.", "code": "AUTH_REQUIRED"},
                        status=401,
                    )
                )
                return

            handler, params = router.match(self.command, path)
            if not handler:
                self._send_response(Response.json({"error": "Ruta de API no encontrada."}, status=404))
                return

            try:
                body = self._read_json_body() if self.command in ("POST", "PUT", "PATCH") else None
                req = Request(
                    method=self.command,
                    path=path,
                    query=query,
                    params=params,
                    body=body,
                    headers={k.lower(): v for k, v in self.headers.items()},
                    client_ip=self.client_address[0] if self.client_address else "127.0.0.1",
                    user=current_user,
                )
                resp = handler(req)
                self._send_response(resp)
            except AppError as err:
                self._send_response(
                    Response.json({"error": err.message, "code": err.code}, status=err.status_code)
                )
            except Exception:
                # Nunca filtrar stack traces ni SQL al cliente
                self._send_response(
                    Response.json(
                        {"error": "Ocurrio un error interno al procesar la solicitud.", "code": "INTERNAL_ERROR"},
                        status=500,
                    )
                )

        def do_GET(self):
            self._dispatch()

        def do_HEAD(self):
            self._dispatch()

        def do_POST(self):
            self._dispatch()

        def do_PUT(self):
            self._dispatch()

        def do_DELETE(self):
            self._dispatch()

    return CarteraHTTPHandler
