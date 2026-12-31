"""Rutas REST para la cartera de clientes."""

from server.routes.router import Request, Response, Router
from server.security import auth
from server.services import customer_service


def register_customer_routes(router: Router) -> None:
    def list_handler(req: Request) -> Response:
        customers = customer_service.list_customers(
            search=req.query.get("search", ""),
            filter_status=req.query.get("filter", "all"),
        )
        return Response.json({"customers": customers})

    def detail_handler(req: Request) -> Response:
        customer = customer_service.get_customer_detail(req.params["id"])
        return Response.json({"customer": customer})

    def create_handler(req: Request) -> Response:
        customer = customer_service.create_customer(req.body or {})
        return Response.json({"customer": customer}, status=201)

    def update_handler(req: Request) -> Response:
        customer = customer_service.update_customer(req.params["id"], req.body or {})
        return Response.json({"customer": customer})

    def delete_handler(req: Request) -> Response:
        auth.require_developer(req.user)
        result = customer_service.delete_customer(req.params["id"])
        return Response.json(result)

    router.get("/api/customers", list_handler)
    router.get("/api/customers/:id", detail_handler)
    router.post("/api/customers", create_handler)
    router.put("/api/customers/:id", update_handler)
    router.delete("/api/customers/:id", delete_handler)
