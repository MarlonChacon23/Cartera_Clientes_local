"""Punto de entrada principal del servidor local de Cartera de Clientes."""

from http.server import ThreadingHTTPServer
import sys
from pathlib import Path

# Permitir ejecutar tanto `python server/app.py` como `python -m server.app`
ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from server import config
from server.db.database import init_db
from server.routes.auth_routes import register_auth_routes
from server.routes.customer_routes import register_customer_routes
from server.routes.dashboard_routes import register_dashboard_routes
from server.routes.invoice_routes import register_invoice_routes
from server.routes.payment_routes import register_payment_routes
from server.routes.product_routes import register_product_routes
from server.routes.router import Router, create_http_handler
from server.routes.settings_routes import register_settings_routes
from server.routes.user_routes import register_user_routes


def build_router() -> Router:
    router = Router()
    register_auth_routes(router)
    register_dashboard_routes(router)
    register_customer_routes(router)
    register_product_routes(router)
    register_invoice_routes(router)
    register_payment_routes(router)
    register_settings_routes(router)
    register_user_routes(router)
    return router


def create_server(host: str | None = None, port: int | None = None) -> ThreadingHTTPServer:
    init_db()
    router = build_router()
    handler_cls = create_http_handler(router)
    bind_host = host or config.HOST
    bind_port = config.PORT if port is None else port
    return ThreadingHTTPServer((bind_host, bind_port), handler_cls)


def main() -> None:
    try:
        server = create_server()
    except OSError as err:
        print("==========================================================")
        print("  AVISO: El puerto 3000 ya esta ocupado por otra ventana")
        print("  del servidor que sigue abierta.")
        print("  Cierra las ventanas negras anteriores y vuelve a abrir iniciar.bat.")
        print(f"  Detalle: {err}")
        print("==========================================================", flush=True)
        sys.exit(1)

    host, port = server.server_address
    print("==========================================================")
    print("  CARTERA DE CLIENTES - LOCAL DE COMIDA DE ANIMALES")
    print(f"  Sistema activo en: http://{host}:{port}")
    print(f"  Base de datos:     {config.DB_PATH}")
    print("  (No cierres esta ventana mientras uses el sistema)")
    print("==========================================================", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nCerrando servidor de forma segura...", flush=True)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
