"""What the API keeps when something breaks (ADR 0098): enough to debug, and nothing a person
typed. The row must never carry the request's body, form, query, headers, or sender."""

import pytest
from fastapi import APIRouter
from fastapi.testclient import TestClient

SECRET = "my neighbour Maria Santos at 14 Mabini Street said the dike was never built"


def as_(accounts, name: str) -> dict:
    return {"Authorization": f"Bearer {accounts['tokens'][name]}"}


@pytest.fixture
def breaking(app):
    """A route that raises, mounted for one test, shaped like the report form."""
    router = APIRouter()

    @router.post("/test-only/break/{contract_id}")
    def boom(contract_id: str, body: str = "", latitude: float = 0.0) -> dict:
        raise RuntimeError("the thing went wrong")

    app.include_router(router)
    yield TestClient(app, client=("10.9.9.9", 50000), raise_server_exceptions=False)
    app.router.routes = [r for r in app.router.routes if r not in router.routes]


def break_it(client):
    return client.post(
        "/test-only/break/24MC0100",
        params={"body": SECRET, "latitude": 10.3},
        headers={"X-Secret-Header": SECRET},
    )


def test_an_unhandled_error_answers_plainly_and_leaves_a_row(breaking, rows):
    before = len(rows("errors"))
    answer = break_it(breaking)

    assert answer.status_code == 500
    # The person is told something went wrong, never what or where.
    assert answer.json() == {"detail": "Something went wrong at our end. Please try again."}
    assert "RuntimeError" not in answer.text and "Traceback" not in answer.text

    assert len(rows("errors")) == before + 1
    (row,) = rows("errors", "select=*&order=id.desc&limit=1")
    assert row["kind"] == "RuntimeError"
    assert row["message"] == "the thing went wrong"
    assert row["method"] == "POST"
    # The route's pattern, so a contract ID or a tracking code is never what we keep.
    assert row["route"] == "/test-only/break/{contract_id}"
    assert "24MC0100" not in row["route"]
    assert "boom" in row["trace"] and "RuntimeError" in row["trace"]


def test_nothing_a_person_typed_is_kept(breaking, rows):
    break_it(breaking)

    (row,) = rows("errors", "select=*&order=id.desc&limit=1")
    whole = " ".join(str(value) for value in row.values())
    for leaked in (SECRET, "Maria Santos", "Mabini", "10.3", "10.9.9.9", "X-Secret-Header"):
        assert leaked not in whole, leaked


def test_a_database_that_cannot_record_still_answers_the_person(breaking, rows, db, monkeypatch):
    """Recording is best effort: a database that cannot take the row must not turn one failure
    into two."""
    real = db.rpc

    def refuse(function, args):
        if function == "record_error":
            raise RuntimeError("the database is away")
        return real(function, args)

    monkeypatch.setattr(db, "rpc", refuse)
    before = len(rows("errors"))

    answer = break_it(breaking)

    assert answer.status_code == 500
    assert answer.json() == {"detail": "Something went wrong at our end. Please try again."}
    assert len(rows("errors")) == before


def test_only_an_administrator_reads_the_errors(client, accounts):
    assert client.get("/staff/errors").status_code == 401
    for who, expected in (("outsider", 403), ("reviewer", 403), ("administrator", 200)):
        assert client.get("/staff/errors", headers=as_(accounts, who)).status_code == expected, who
