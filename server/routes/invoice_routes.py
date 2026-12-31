"""Rutas REST para facturas / notas de venta."""

from server.routes.router import Request, Response, Router
from server.security import auth
from server.services import invoice_service


def register_invoice_routes(router: Router) -> None:
    def list_handler(req: Request) -> Response:
        cid = req.query.get("customer_id")
        invoices = invoice_service.list_invoices(
            search=req.query.get("search", ""),
            status=req.query.get("status", "all"),
            customer_id=int(cid) if cid and cid.isdigit() else None,
        )
        return Response.json({"invoices": invoices})

    def detail_handler(req: Request) -> Response:
        invoice = invoice_service.get_invoice(req.params["id"])
        return Response.json({"invoice": invoice})

    def parse_xml_handler(req: Request) -> Response:
        xml_content = (req.body or {}).get("xml_content", "")
        parsed = invoice_service.parse_xml_invoice(xml_content)
        return Response.json({"parsed": parsed})

    def create_handler(req: Request) -> Response:
        actor = req.user["username"] if req.user else ""
        invoice = invoice_service.create_invoice(req.body or {}, created_by=actor)
        return Response.json({"invoice": invoice}, status=201)

    def void_handler(req: Request) -> Response:
        auth.require_developer(req.user)
        reason = (req.body or {}).get("reason", "")
        invoice = invoice_service.void_invoice(req.params["id"], reason=reason)
        return Response.json({"invoice": invoice})

    def delete_handler(req: Request) -> Response:
        auth.require_developer(req.user)
        result = invoice_service.delete_invoice(req.params["id"])
        return Response.json(result)

    router.get("/api/invoices", list_handler)
    router.post("/api/invoices/parse-xml", parse_xml_handler)
    router.get("/api/invoices/:id", detail_handler)
    router.post("/api/invoices", create_handler)
    router.post("/api/invoices/:id/void", void_handler)
    router.delete("/api/invoices/:id", delete_handler)
