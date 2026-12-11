"""Make someone an administrator and print their invite link: how the first administrator is set
up (after that, people apply to be watchers and an administrator approves them).

    uv run --package ghostwatch-api python -m ghostwatch_api.first_admin someone@example.com
    uv run --package ghostwatch-api python -m ghostwatch_api.first_admin someone@example.com --schema test

The link lets them set a password at the staff page; it works once and expires within about an
hour, so run this when they can open it. --schema test also lists them in the test schema, for
trying the staff pages against a local API on the test schema (each API test run empties it).
"""

import argparse

from ghostwatch_api.settings import settings
from ghostwatch_api.staff import STAFF_PAGE
from ghostwatch_api.supabase import Supabase


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("email")
    parser.add_argument("--schema", choices=["public", "test"], default="public")
    args = parser.parse_args()
    email = args.email.strip().lower()

    db = Supabase(settings(), schema=args.schema)
    user_id, link = db.invite_link(email, STAFF_PAGE)
    db.rpc(
        "set_staff",
        {
            "p_actor": user_id,
            "p_user_id": user_id,
            "p_email": email,
            "p_role": "administrator",
            "p_active": True,
        },
    )
    print(f"{email} is an administrator in the {args.schema} schema.")
    print(f"Invite link (open it soon; it works once): {link}")


if __name__ == "__main__":
    main()
