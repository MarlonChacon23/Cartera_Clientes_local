"""Rutas de autenticacion multiusuario (solo login, logout y estado; sin creacion web de admins)."""

from server.routes.router import Request, Response, Router
from server.security import auth


def register_auth_routes(router: Router) -> None:
    def status_handler(req: Request) -> Response:
        return Response.json(auth.get_auth_status(req.headers.get("cookie")))

    def login_handler(req: Request) -> Response:
        data = req.body or {}
        token, user = auth.login(
            username=data.get("username", ""),
            password=data.get("password", ""),
            client_ip=req.client_ip,
        )
        return Response.json(
            {"ok": True, "authenticated": True, "user": user},
            headers={"Set-Cookie": auth.build_session_cookie(token)},
        )

    def logout_handler(req: Request) -> Response:
        token = auth.extract_session_token(req.headers.get("cookie"))
        auth.revoke_session(token)
        return Response.json(
            {"ok": True, "authenticated": False},
            headers={"Set-Cookie": auth.clear_session_cookie()},
        )

    router.get("/api/auth/status", status_handler)
    router.post("/api/auth/login", login_handler)
    router.post("/api/auth/logout", logout_handler)
