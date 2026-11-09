"""The API's tests run against the real Supabase project, in its `test` schema and the buckets'
`test/` folder, never the public tables (docs/plans/2026-11-08-reports.md). Each run starts from
an empty test schema and no test photos, and leaves its own behind for the browser tests.
"""

import itertools
import secrets

import httpx
import pytest
from fastapi.testclient import TestClient
from ghostwatch_api.app import ORIGINALS, create_app
from ghostwatch_api.settings import settings
from ghostwatch_api.supabase import Supabase

PUBLISHED = "report-photos"


@pytest.fixture(scope="session")
def db() -> Supabase:
    # Emptied at the start, rows and photos together, so what a run leaves behind stays
    # consistent (the web app's browser tests read it).
    test = Supabase(settings(), schema="test")
    test.rpc("reset", {})
    for bucket in (ORIGINALS, PUBLISHED):
        test.remove(bucket, test.files(bucket, "test"))
    return test


@pytest.fixture(scope="session")
def app(db):
    return create_app(db)


_addresses = (f"10.0.0.{n}" for n in itertools.count(1))


@pytest.fixture
def client(app) -> TestClient:
    """A client from its own network address, so each test starts under the spam limit."""
    return TestClient(app, client=(next(_addresses), 50000))


@pytest.fixture
def rows(db):
    """Rows of a test table, read with the secret key (the public can't)."""

    def read(table: str, query: str = "select=*") -> list[dict]:
        response = db.client.get(
            f"{db.url}/rest/v1/{table}?{query}", headers={"Accept-Profile": "test"}
        )
        response.raise_for_status()
        return response.json()

    return read


@pytest.fixture(scope="session")
def accounts(db):
    """Throwaway accounts, signed in for real: an investigator, an administrator, and someone who
    isn't staff. Deleted (with anything invited during the run) at the end."""
    s = settings()
    created: list[str] = []
    tokens: dict[str, str] = {}
    ids: dict[str, str] = {}
    for name in ("investigator", "administrator", "outsider"):
        email = f"gw-test-{name}-{secrets.token_hex(4)}@example.com"
        password = secrets.token_urlsafe(18)
        user = db.client.post(
            f"{s.supabase_url}/auth/v1/admin/users",
            json={"email": email, "password": password, "email_confirm": True},
        )
        user.raise_for_status()
        ids[name] = user.json()["id"]
        created.append(ids[name])
        session = httpx.post(
            f"{s.supabase_url}/auth/v1/token?grant_type=password",
            headers={"apikey": s.supabase_publishable_key},
            json={"email": email, "password": password},
        )
        session.raise_for_status()
        tokens[name] = session.json()["access_token"]
        if name != "outsider":
            db.rpc(
                "set_staff",
                {
                    "p_actor": ids[name],
                    "p_user_id": ids[name],
                    "p_email": email,
                    "p_role": name,
                    "p_active": True,
                },
            )
    yield {"tokens": tokens, "ids": ids, "created": created}
    for user_id in created:
        db.delete_user(user_id)
