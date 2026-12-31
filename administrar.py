"""
Herramienta de consola EXCLUSIVA del Desarrollador.
Permite crear/restablecer cuentas y generar una base limpia lista para el PC del local
sin exponer jamas creacion de administradores en la interfaz web.

Uso:
  python administrar.py
"""

import getpass
from pathlib import Path
import sqlite3
import sys

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from server import config
from server.db.database import init_db, read_conn
from server.security import auth
from server.utils.validation import AppError


def _prompt_password(label: str) -> str:
    while True:
        p1 = getpass.getpass(f"{label} (min. 4 caracteres): ").strip()
        if len(p1) < 4:
            print("  -> Debe tener al menos 4 caracteres.")
            continue
        p2 = getpass.getpass("Confirmar clave: ").strip()
        if p1 != p2:
            print("  -> Las claves no coinciden. Intenta de nuevo.")
            continue
        return p1


def _list_users() -> None:
    with read_conn() as conn:
        rows = conn.execute(
            "SELECT id, username, full_name, role, active FROM users ORDER BY role ASC, username ASC"
        ).fetchall()
    print("\n--- USUARIOS ACTUALES ---")
    if not rows:
        print("  (Aun no hay usuarios creados)")
    for r in rows:
        estado = "Activo" if r["active"] else "Inactivo"
        rol = "DESARROLLADOR" if r["role"] == "developer" else "LOCAL"
        print(f"  [{r['id']}] @{r['username']} | {r['full_name']} | {rol} | {estado}")


def _create_or_reset(role: str) -> None:
    rol_txt = "Desarrollador (Acceso total)" if role == "developer" else "Local (Solo cartera)"
    print(f"\n--- Crear o restablecer usuario: {rol_txt} ---")
    default_user = "dev" if role == "developer" else "local"
    default_name = "Desarrollador" if role == "developer" else "Mostrador Local"

    username = input(f"Usuario [{default_user}]: ").strip() or default_user
    full_name = input(f"Nombre visible [{default_name}]: ").strip() or default_name
    password = _prompt_password("Clave o PIN")

    try:
        user = auth.provision_user_cli(
            username=username,
            password=password,
            full_name=full_name,
            role=role,
            overwrite=True,
        )
        print(f"  OK: Usuario '@{user['username']}' ({user['role']}) guardado correctamente.")
    except AppError as err:
        print(f"  ERROR: {err.message}")


def _export_clean_db_for_shop() -> None:
    """Genera una base limpia (solo configuracion + usuarios + catalogo opcional, 0 clientes/facturas de prueba)."""
    print("\n--- Generar base limpia para instalar en el PC del local ---")
    with read_conn() as conn:
        users_count = conn.execute("SELECT COUNT(*) AS c FROM users WHERE role = 'developer' AND active = 1").fetchone()["c"]
    if users_count == 0:
        print("  ERROR: Primero crea al menos tu cuenta de Desarrollador (opcion 1).")
        return

    include_products = input("¿Conservar tu catalogo de productos en la base del local? (s/N): ").strip().lower() == "s"
    out_dir = config.DATA_DIR / "para_el_local"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / "cartera.sqlite"
    if out_path.exists():
        out_path.unlink()

    init_db(out_path)

    src = sqlite3.connect(str(config.DB_PATH))
    src.row_factory = sqlite3.Row
    dst = sqlite3.connect(str(out_path))
    try:
        # Copiar configuracion del negocio y cuentas de usuario (ya cifradas)
        for r in src.execute("SELECT key, value FROM settings").fetchall():
            dst.execute("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", (r["key"], r["value"]))

        for r in src.execute(
            "SELECT username, full_name, role, password_hash, password_salt, active, created_at, updated_at FROM users"
        ).fetchall():
            dst.execute(
                """
                INSERT INTO users (username, full_name, role, password_hash, password_salt, active, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                tuple(r),
            )

        if include_products:
            for r in src.execute(
                "SELECT code, name, category, unit, price, active, created_at, updated_at FROM products WHERE active = 1"
            ).fetchall():
                dst.execute(
                    """
                    INSERT INTO products (code, name, category, unit, price, active, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    tuple(r),
                )

        dst.commit()
    finally:
        src.close()
        dst.close()

    print(f"\n  OK: Base limpia generada en:\n      {out_path}")
    print("  Como usarla en el PC del local:")
    print("    1. Copia la carpeta del proyecto (SIN copiar administrar.py si no quieres dejarlo alla).")
    print("    2. Coloca este archivo en data\\cartera.sqlite en el PC del local.")
    print("    3. Al abrir iniciar.bat solo aparecera 'Iniciar sesion' con las cuentas que tu definiste.")


def main() -> None:
    init_db()
    print("==========================================================")
    print("  CONSOLA DEL DESARROLLADOR - CARTERA DE CLIENTES")
    print(f"  Base de datos: {config.DB_PATH}")
    print("==========================================================")

    while True:
        print("\nElige una opcion:")
        print("  1. Crear o restablecer cuenta Desarrollador (acceso completo)")
        print("  2. Crear o restablecer cuenta Local (solo sistema de cartera)")
        print("  3. Ver usuarios actuales")
        print("  4. Generar base limpia lista para el PC del local")
        print("  0. Salir")

        choice = input("\nOpcion: ").strip()
        if choice == "1":
            _create_or_reset("developer")
        elif choice == "2":
            _create_or_reset("local")
        elif choice == "3":
            _list_users()
        elif choice == "4":
            _export_clean_db_for_shop()
        elif choice == "0":
            print("Listo. Hasta luego.")
            break
        else:
            print("Opcion no valida.")


if __name__ == "__main__":
    main()
