"""Rutas REST para el panel general (Dashboard)."""

from server.routes.router import Request, Response, Router
from server.services import dashboard_service


def register_dashboard_routes(router: Router) -> None:
    def summary_handler(_req: Request) -> Response:
        return Response.json(dashboard_service.get_dashboard_summary())

    router.get("/api/dashboard", summary_handler)
