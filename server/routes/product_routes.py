"""Rutas REST para el catalogo de productos."""

from server.routes.router import Request, Response, Router
from server.security import auth
from server.services import product_service


def register_product_routes(router: Router) -> None:
    def list_handler(req: Request) -> Response:
        products = product_service.list_products(
            search=req.query.get("search", ""),
            category=req.query.get("category", ""),
            include_inactive=req.query.get("include_inactive") == "1",
        )
        return Response.json({"products": products})

    def create_handler(req: Request) -> Response:
        product = product_service.create_product(req.body or {})
        return Response.json({"product": product}, status=201)

    def update_handler(req: Request) -> Response:
        product = product_service.update_product(req.params["id"], req.body or {})
        return Response.json({"product": product})

    def delete_handler(req: Request) -> Response:
        auth.require_developer(req.user)
        result = product_service.delete_product(req.params["id"])
        return Response.json(result)

    router.get("/api/products", list_handler)
    router.post("/api/products", create_handler)
    router.put("/api/products/:id", update_handler)
    router.delete("/api/products/:id", delete_handler)
