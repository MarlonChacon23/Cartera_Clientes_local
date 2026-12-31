"""Rutas REST para pagos y abonos hibridos."""

from server.routes.router import Request, Response, Router
from server.security import auth
from server.services import payment_service
from server.utils.validation import today_iso


def register_payment_routes(router: Router) -> None:
    def list_handler(req: Request) -> Response:
        cid = req.query.get("customer_id")
        payments = payment_service.list_payments(
            customer_id=int(cid) if cid and cid.isdigit() else None,
        )
        return Response.json({"payments": payments})

    def create_handler(req: Request) -> Response:
        actor = req.user["username"] if req.user else ""
        payload = dict(req.body or {})
        # El rol Local (vendedor) siempre registra abonos con la fecha real de hoy
        if not req.user or req.user.get("role") != "developer":
            payload["date"] = today_iso()
        payment = payment_service.create_payment(payload, created_by=actor)
        return Response.json({"payment": payment}, status=201)

    def void_handler(req: Request) -> Response:
        auth.require_developer(req.user)
        reason = (req.body or {}).get("reason", "")
        payment = payment_service.void_payment(req.params["id"], reason=reason)
        return Response.json({"payment": payment})

    router.get("/api/payments", list_handler)
    router.post("/api/payments", create_handler)
    router.post("/api/payments/:id/void", void_handler)
