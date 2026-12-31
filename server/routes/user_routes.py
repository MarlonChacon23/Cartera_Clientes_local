"""Rutas REST para administracion de usuarios y roles (solo rol developer)."""

from server.routes.router import Request, Response, Router
from server.security import auth
from server.services import user_service


def register_user_routes(router: Router) -> None:
    def list_handler(req: Request) -> Response:
        auth.require_developer(req.user)
        return Response.json({"users": user_service.list_users()})

    def create_handler(req: Request) -> Response:
        auth.require_developer(req.user)
        user = user_service.create_user(req.body or {})
        return Response.json({"user": user}, status=201)

    def update_handler(req: Request) -> Response:
        auth.require_developer(req.user)
        user = user_service.update_user(req.params["id"], req.body or {}, acting_user_id=req.user["id"])
        return Response.json({"user": user})

    def delete_handler(req: Request) -> Response:
        auth.require_developer(req.user)
        res = user_service.delete_user(req.params["id"], acting_user_id=req.user["id"])
        return Response.json(res)

    router.get("/api/users", list_handler)
    router.post("/api/users", create_handler)
    router.put("/api/users/:id", update_handler)
    router.delete("/api/users/:id", delete_handler)
