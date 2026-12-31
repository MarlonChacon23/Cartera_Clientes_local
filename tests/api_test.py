"""Pruebas automatizadas de API, logica hibrida de cartera, Dashboard y control de roles (RBAC)."""

import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request as UrlRequest, urlopen

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from server import config
from server.app import create_server
from server.security import auth
from server.utils.validation import today_iso


class CarteraApiTest(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.orig_db_path = config.DB_PATH
        self.orig_data_dir = config.DATA_DIR
        config.DATA_DIR = Path(self.tmp_dir.name)
        config.DB_PATH = config.DATA_DIR / "test_cartera.sqlite"
        auth.reset_rate_limits()

        self.server = create_server(host="127.0.0.1", port=0)
        self.port = self.server.server_address[1]
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=3)
        config.DB_PATH = self.orig_db_path
        config.DATA_DIR = self.orig_data_dir
        self.tmp_dir.cleanup()

    def req(self, method: str, path: str, body=None, cookie: str | None = None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {}
        if data is not None:
            headers["Content-Type"] = "application/json"
        if cookie:
            headers["Cookie"] = cookie

        r = UrlRequest(f"{self.base_url}{path}", data=data, headers=headers, method=method)
        try:
            with urlopen(r) as resp:
                raw = resp.read()
                ctype = resp.headers.get("Content-Type", "")
                parsed = json.loads(raw.decode("utf-8")) if "application/json" in ctype else raw
                return resp.status, parsed, resp.headers
        except HTTPError as err:
            try:
                raw = err.read()
                try:
                    parsed = json.loads(raw.decode("utf-8"))
                except Exception:
                    parsed = raw
                return err.code, parsed, err.headers
            finally:
                err.close()

    def setup_accounts(self) -> tuple[str, str]:
        st, status_data, _ = self.req("GET", "/api/auth/status")
        self.assertEqual(st, 200)
        self.assertFalse(status_data["initialized"])
        self.assertFalse(status_data["authenticated"])

        # Verificar que NO existe creacion web de administradores (/api/auth/setup bloqueado/inexistente)
        st, _, _ = self.req("POST", "/api/auth/setup", {"dev_username": "hacker", "dev_password": "1234"})
        self.assertIn(st, (401, 403, 404))

        # Provisionamiento exclusivo desde consola del desarrollador
        auth.provision_user_cli("dev", "DevPassword99", "Marlon Dev", role="developer")
        auth.provision_user_cli("local", "LocalPassword11", "Mostrador Nutril", role="local")

        st, ddata, dhdrs = self.req("POST", "/api/auth/login", {
            "username": "dev",
            "password": "DevPassword99",
        })
        self.assertEqual(st, 200)
        self.assertEqual(ddata["user"]["role"], "developer")
        set_cookie = dhdrs.get("Set-Cookie", "")
        self.assertIn("HttpOnly", set_cookie)
        self.assertIn("SameSite=Strict", set_cookie)
        dev_cookie = set_cookie.split(";")[0]

        st, login_data, lhdrs = self.req("POST", "/api/auth/login", {
            "username": "local",
            "password": "LocalPassword11",
        })
        self.assertEqual(st, 200)
        self.assertEqual(login_data["user"]["role"], "local")
        local_cookie = lhdrs.get("Set-Cookie", "").split(";")[0]
        return dev_cookie, local_cookie

    def test_full_hybrid_cartera_workflow_and_rbac(self):
        dev_cookie, local_cookie = self.setup_accounts()

        # El usuario LOCAL puede operar la cartera principal (productos, clientes, facturas, abonos, dashboard)
        st, data, _ = self.req("POST", "/api/products", {
            "name": "Dog Chow Adulto 20kg",
            "category": "Perros",
            "unit": "Bulto",
            "price": 45.50,
        }, cookie=local_cookie)
        self.assertEqual(st, 201)
        prod_id = data["product"]["id"]

        st, data, _ = self.req("POST", "/api/customers", {
            "name": "Maria Gonzalez",
            "phone": "099888777",
            "credit_limit": 100,
        }, cookie=local_cookie)
        self.assertEqual(st, 201)
        cust_id = data["customer"]["id"]

        # Factura #1 creada por el LOCAL con abono inicial y total manipulado (el servidor recalcula)
        st, data, _ = self.req("POST", "/api/invoices", {
            "customer_id": cust_id,
            "date": "2026-12-26",
            "total": 1.00,
            "initial_payment": 10.00,
            "payment_method": "Efectivo",
            "items": [
                {
                    "product_id": prod_id,
                    "description": "Dog Chow Adulto 20kg",
                    "unit": "Bulto",
                    "quantity": 1,
                    "unit_price": 45.50,
                },
                {
                    "product_id": None,
                    "description": "Comida Gato Suelta",
                    "unit": "Lb",
                    "quantity": 2,
                    "unit_price": 2.25,
                    "save_to_catalog": True,
                },
            ],
        }, cookie=local_cookie)
        self.assertEqual(st, 201)
        inv1 = data["invoice"]
        self.assertEqual(inv1["total"], 50.00)
        self.assertEqual(inv1["balance"], 40.00)
        self.assertEqual(inv1["status"], "Parcial")
        self.assertEqual(inv1["created_by"], "local")

        # Factura #2: $70.00 todo fiado
        st, data, _ = self.req("POST", "/api/invoices", {
            "customer_id": cust_id,
            "date": "2026-12-27",
            "items": [
                {"description": "Bulto Cachorro 25kg", "unit": "Bulto", "quantity": 1, "unit_price": 70.00}
            ],
        }, cookie=local_cookie)
        self.assertEqual(st, 201)
        inv2 = data["invoice"]

        # Abono HIBRIDO FIFO de $60.00 registrado por el LOCAL (aunque envie fecha pasada, el servidor fija hoy)
        st, pdata, _ = self.req("POST", "/api/payments", {
            "customer_id": cust_id,
            "amount": 60.00,
            "method": "Transferencia",
            "mode": "fifo",
            "date": "2020-01-01",
        }, cookie=local_cookie)
        self.assertEqual(st, 201)
        fifo_pay = pdata["payment"]
        self.assertEqual(len(fifo_pay["allocations"]), 2)
        self.assertEqual(fifo_pay["created_by"], "local")
        self.assertEqual(fifo_pay["date"], today_iso())

        # Dashboard visible para LOCAL con graficas de 7 dias y desglose
        st, dash, _ = self.req("GET", "/api/dashboard", cookie=local_cookie)
        self.assertEqual(st, 200)
        self.assertEqual(dash["kpis"]["total_receivable"], 50.00)
        self.assertEqual(len(dash["charts"]["daily_7d"]), 7)
        self.assertEqual(dash["charts"]["invoice_status"]["paid"]["count"], 1)
        self.assertEqual(dash["charts"]["invoice_status"]["partial"]["count"], 1)

        # --- VERIFICACION ESTRICTA DE PERMISOS RBAC (LOCAL BLOQUEADO CON 403) ---
        st, _, _ = self.req("GET", "/api/users", cookie=local_cookie)
        self.assertEqual(st, 403)
        st, _, _ = self.req("PUT", "/api/settings", {"business_name": "Hack"}, cookie=local_cookie)
        self.assertEqual(st, 403)
        st, _, _ = self.req("GET", "/api/backup", cookie=local_cookie)
        self.assertEqual(st, 403)
        st, _, _ = self.req("DELETE", f"/api/products/{prod_id}", cookie=local_cookie)
        self.assertEqual(st, 403)
        st, _, _ = self.req("POST", f"/api/payments/{fifo_pay['id']}/void", {"reason": "Intento"}, cookie=local_cookie)
        self.assertEqual(st, 403)
        st, _, _ = self.req("POST", f"/api/invoices/{inv2['id']}/void", {"reason": "Intento"}, cookie=local_cookie)
        self.assertEqual(st, 403)

        # --- DESARROLLADOR TIENE ACCESO COMPLETO ---
        st, users_res, _ = self.req("GET", "/api/users", cookie=dev_cookie)
        self.assertEqual(st, 200)
        self.assertEqual(len(users_res["users"]), 2)

        # Desarrollador puede crear otro cajero y cambiar configuracion
        st, new_u, _ = self.req("POST", "/api/users", {
            "full_name": "Caja Tarde",
            "username": "caja2",
            "role": "local",
            "password": "CajaPassword2",
        }, cookie=dev_cookie)
        self.assertEqual(st, 201)

        st, set_res, _ = self.req("PUT", "/api/settings", {"business_name": "Tienda Nutril"}, cookie=dev_cookie)
        self.assertEqual(st, 200)
        self.assertEqual(set_res["settings"]["business_name"], "Tienda Nutril")

        # Desarrollador puede anular abono FIFO y recalcula saldos
        st, _, _ = self.req("POST", f"/api/payments/{fifo_pay['id']}/void", {"reason": "Correccion"}, cookie=dev_cookie)
        self.assertEqual(st, 200)

        st, cdetail, _ = self.req("GET", f"/api/customers/{cust_id}", cookie=dev_cookie)
        self.assertEqual(cdetail["customer"]["summary"]["balance"], 110.00)

        # Desarrollador puede descargar backup valido SQLite
        st, raw_db, _ = self.req("GET", "/api/backup", cookie=dev_cookie)
        self.assertEqual(st, 200)
        self.assertTrue(raw_db.startswith(b"SQLite format 3\x00"))

        # No permitir desactivar al unico desarrollador activo
        dev_user_id = next(u["id"] for u in users_res["users"] if u["role"] == "developer")
        st, _, _ = self.req("PUT", f"/api/users/{dev_user_id}", {"role": "local"}, cookie=dev_cookie)
        self.assertEqual(st, 400)

        # LOCAL no puede eliminar cliente (403), pero DESARROLLADOR si puede aunque tenga saldo pendiente
        st, _, _ = self.req("DELETE", f"/api/customers/{cust_id}", cookie=local_cookie)
        self.assertEqual(st, 403)

        st, del_res, _ = self.req("DELETE", f"/api/customers/{cust_id}", cookie=dev_cookie)
        self.assertEqual(st, 200)
        self.assertTrue(del_res["deleted"])

        st, dash_after, _ = self.req("GET", "/api/dashboard", cookie=dev_cookie)
        self.assertEqual(dash_after["kpis"]["total_receivable"], 0.00)
        self.assertEqual(dash_after["kpis"]["total_customers"], 0)

    def test_security_headers_lockout_traversal_and_sqli(self):
        # Antes de configurar acceso, la API esta protegida
        st, err, _ = self.req("GET", "/api/customers")
        self.assertEqual(st, 401)
        self.assertEqual(err.get("code"), "AUTH_REQUIRED")

        # Cabeceras y path traversal
        st, _, hdrs = self.req("GET", "/")
        self.assertEqual(st, 200)
        self.assertEqual(hdrs.get("X-Frame-Options"), "DENY")
        self.assertEqual(hdrs.get("X-Content-Type-Options"), "nosniff")
        st, _, _ = self.req("GET", "/..%2Fserver%2Fconfig.py")
        self.assertIn(st, (403, 404))

        dev_cookie, _ = self.setup_accounts()

        # Verificar que /api/auth/setup tampoco existe despues de provisionar
        st, _, _ = self.req("POST", "/api/auth/setup", {"dev_username": "x", "dev_password": "1234"})
        self.assertIn(st, (401, 403, 404))

        # SQL injection en busqueda no rompe ni filtra
        sqli = quote("' OR '1'='1")
        st, res, _ = self.req("GET", f"/api/customers?search={sqli}", cookie=dev_cookie)
        self.assertEqual(st, 200)
        self.assertEqual(res["customers"], [])

        # Cerrar sesion invalida cookie
        st, _, _ = self.req("POST", "/api/auth/logout", cookie=dev_cookie)
        self.assertEqual(st, 200)
        st, _, _ = self.req("GET", "/api/customers", cookie=dev_cookie)
        self.assertEqual(st, 401)

        # 5 intentos fallidos -> bloqueo 429
        for _ in range(4):
            st, _, _ = self.req("POST", "/api/auth/login", {"username": "dev", "password": "mal"})
            self.assertEqual(st, 401)
        st, _, _ = self.req("POST", "/api/auth/login", {"username": "dev", "password": "mal"})
        self.assertEqual(st, 429)

    def test_sri_xml_import_auto_create_duplicates_and_xxe(self):
        _, local_cookie = self.setup_accounts()

        # 1. Bloqueo XXE / DTD en XML
        xxe_xml = '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><factura>&xxe;</factura>'
        st, err, _ = self.req("POST", "/api/invoices/parse-xml", {"xml_content": xxe_xml}, cookie=local_cookie)
        self.assertEqual(st, 400)

        # 2. XML autentico estilo SRI (con <autorizacion><comprobante><![CDATA[...]]>,
        #    dos productos con mismo codigo '47', y un producto con IVA 15%)
        sample_xml = """<?xml version="1.0" encoding="UTF-8"?>
<autorizacion>
  <estado>AUTORIZADO</estado>
  <numeroAutorizacion>0212202601050223026100120010020000085210004703811</numeroAutorizacion>
  <comprobante><![CDATA[<?xml version="1.0" encoding="UTF-8"?><factura id="comprobante" version="1.1.0">
    <infoTributaria>
      <razonSocial>LOCAL PRUEBA</razonSocial>
      <claveAcceso>0212202601050223026100120010020000085210004703811</claveAcceso>
      <estab>001</estab>
      <ptoEmi>002</ptoEmi>
      <secuencial>000008521</secuencial>
    </infoTributaria>
    <infoFactura>
      <fechaEmision>02/12/2026</fechaEmision>
      <razonSocialComprador>CLIENTE PRUEBA XML </razonSocialComprador>
      <identificacionComprador>0502283328001</identificacionComprador>
      <direccionComprador>SAN MARCOS</direccionComprador>
      <totalDescuento>0</totalDescuento>
      <importeTotal>173.00</importeTotal>
    </infoFactura>
    <detalles>
      <detalle>
        <codigoPrincipal>47</codigoPrincipal>
        <descripcion>VITAMIX</descripcion>
        <cantidad>5</cantidad>
        <precioUnitario>27</precioUnitario>
        <descuento>0</descuento>
        <precioTotalSinImpuesto>135</precioTotalSinImpuesto>
        <impuestos><impuesto><codigo>2</codigo><tarifa>0</tarifa><valor>0</valor></impuesto></impuestos>
      </detalle>
      <detalle>
        <codigoPrincipal>47</codigoPrincipal>
        <descripcion>CASCARILLA DE ARROZ</descripcion>
        <cantidad>5</cantidad>
        <precioUnitario>3</precioUnitario>
        <descuento>0</descuento>
        <precioTotalSinImpuesto>15</precioTotalSinImpuesto>
        <impuestos><impuesto><codigo>2</codigo><tarifa>0</tarifa><valor>0</valor></impuesto></impuestos>
      </detalle>
      <detalle>
        <codigoPrincipal>ACC01</codigoPrincipal>
        <descripcion>ACCESORIO CON IVA</descripcion>
        <cantidad>2</cantidad>
        <precioUnitario>10</precioUnitario>
        <descuento>0</descuento>
        <precioTotalSinImpuesto>20</precioTotalSinImpuesto>
        <impuestos><impuesto><codigo>2</codigo><tarifa>15</tarifa><valor>3.00</valor></impuesto></impuestos>
      </detalle>
    </detalles>
  </factura>]]></comprobante>
</autorizacion>"""

        # Parsear XML: detecta cliente nuevo y 3 productos nuevos
        st, pres, _ = self.req("POST", "/api/invoices/parse-xml", {"xml_content": sample_xml}, cookie=local_cookie)
        self.assertEqual(st, 200)
        parsed = pres["parsed"]
        self.assertEqual(parsed["invoice_number"], "001-002-000008521")
        self.assertEqual(parsed["date"], "2026-12-02")
        self.assertEqual(parsed["total"], 173.00)
        self.assertTrue(parsed["is_new_customer"])
        self.assertIsNone(parsed["duplicate_invoice"])
        self.assertEqual(parsed["new_products_count"], 3)
        self.assertEqual(parsed["customer"]["name"], "CLIENTE PRUEBA XML")
        self.assertEqual(parsed["customer"]["identification"], "0502283328001")

        # Guardar factura creando cliente y 3 productos nuevos automaticamente
        st, created, _ = self.req("POST", "/api/invoices", {
            "invoice_number": parsed["invoice_number"],
            "access_key": parsed["access_key"],
            "date": parsed["date"],
            "new_customer": parsed["customer"],
            "auto_save_products": True,
            "items": parsed["items"],
            "initial_payment": 23.00,
            "payment_method": "Efectivo",
        }, cookie=local_cookie)
        self.assertEqual(st, 201)
        inv = created["invoice"]
        self.assertEqual(inv["invoice_number"], "001-002-000008521")
        self.assertEqual(inv["total"], 173.00)
        self.assertEqual(inv["balance"], 150.00)
        self.assertEqual(inv["status"], "Parcial")

        # Verificar que los 3 productos se guardaron SIN colisionar el codigo '47'
        st, prods, _ = self.req("GET", "/api/products", cookie=local_cookie)
        self.assertEqual(len(prods["products"]), 3)

        # Re-parsear el mismo XML -> detecta cliente existente Y alerta de factura duplicada
        st, pres2, _ = self.req("POST", "/api/invoices/parse-xml", {"xml_content": sample_xml}, cookie=local_cookie)
        self.assertEqual(st, 200)
        self.assertFalse(pres2["parsed"]["is_new_customer"])
        self.assertIsNotNone(pres2["parsed"]["duplicate_invoice"])
        self.assertEqual(pres2["parsed"]["new_products_count"], 0)

        # Intentar guardar de nuevo el mismo XML -> rechazado con 400
        st, _, _ = self.req("POST", "/api/invoices", {
            "invoice_number": parsed["invoice_number"],
            "access_key": parsed["access_key"],
            "date": parsed["date"],
            "customer_id": inv["customer_id"],
            "items": parsed["items"],
        }, cookie=local_cookie)
        self.assertEqual(st, 400)

        # LOCAL no puede borrar factura (403); DESARROLLADOR si puede y libera el XML y saldo
        st, _, _ = self.req("DELETE", f"/api/invoices/{inv['id']}", cookie=local_cookie)
        self.assertEqual(st, 403)

        st, _, dhdrs = self.req("POST", "/api/auth/login", {"username": "dev", "password": "DevPassword99"})
        self.assertEqual(st, 200)
        dev_cookie = dhdrs.get("Set-Cookie", "").split(";")[0]

        st, del_inv, _ = self.req("DELETE", f"/api/invoices/{inv['id']}", cookie=dev_cookie)
        self.assertEqual(st, 200)
        self.assertTrue(del_inv["deleted"])

        st, cdetail_clean, _ = self.req("GET", f"/api/customers/{inv['customer_id']}", cookie=dev_cookie)
        self.assertEqual(cdetail_clean["customer"]["summary"]["balance"], 0.00)
        self.assertEqual(cdetail_clean["customer"]["summary"]["total_paid"], 0.00)

        # Tras borrar la factura, el mismo XML ya no se marca como duplicado
        st, pres3, _ = self.req("POST", "/api/invoices/parse-xml", {"xml_content": sample_xml}, cookie=dev_cookie)
        self.assertEqual(st, 200)
        self.assertIsNone(pres3["parsed"]["duplicate_invoice"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
