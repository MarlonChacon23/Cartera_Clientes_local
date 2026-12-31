"""Rutas REST para configuracion del local y descarga de respaldo SQLite."""

from datetime import datetime

from server.routes.router import Request, Response, Router
from server.security import auth
from server.services import settings_service


def register_settings_routes(router: Router) -> None:
    def get_handler(_req: Request) -> Response:
        return Response.json({"settings": settings_service.get_settings()})

    def update_handler(req: Request) -> Response:
        auth.require_developer(req.user)
        updated = settings_service.update_settings(req.body or {})
        return Response.json({"settings": updated})

    def backup_handler(req: Request) -> Response:
        auth.require_developer(req.user)
        data = settings_service.export_database_backup()
        stamp = datetime.now().strftime("%Y-%m-%d_%H%M")
        return Response.binary(
            data=data,
            content_type="application/octet-stream",
            filename=f"respaldo_cartera_{stamp}.sqlite",
        )

    router.get("/api/settings", get_handler)
    router.put("/api/settings", update_handler)
    router.get("/api/backup", backup_handler)
