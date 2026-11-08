"""The API's tests run against the real Supabase project, in its `test` schema and the buckets'
`test/` folder, never the public tables (docs/plans/2026-11-08-reports.md). Each run starts from
an empty test schema and removes the photos it stored.
"""

import itertools

import pytest
from fastapi.testclient import TestClient
from ghostwatch_api.app import ORIGINALS, create_app
from ghostwatch_api.settings import settings
from ghostwatch_api.supabase import Supabase

PUBLISHED = "report-photos"


@pytest.fixture(scope="session")
def db() -> Supabase:
    test = Supabase(settings(), schema="test")
    test.rpc("reset", {})
    yield test
    for bucket in (ORIGINALS, PUBLISHED):
        test.remove(bucket, test.files(bucket, "test"))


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
