"""The API's tests run against the real Supabase project, in its `test` schema and the buckets'
`test/` folder, never the public tables (docs/plans/2026-11-08-reports.md). Each run starts from
an empty test schema and no test photos, and leaves its own behind for the browser tests.
"""

import base64
import copy
import datetime as dt
import itertools
import json
import secrets
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from ghostwatch_api.app import ORIGINALS, create_app
from ghostwatch_api.map_build import read_overlay
from ghostwatch_api.settings import settings
from ghostwatch_api.supabase import Supabase

PUBLISHED = "report-photos"

# DPWH's real response for 24MC0100, saved from DPWH's site in a browser (A17's import path; not
# committed, hard rule 5). Tests that import a project use it.
DPWH_RESPONSE = (
    Path(__file__).parents[3] / "data" / "raw" / "dpwh-api" / "2026-11-09" / "24MC0100.json"
)


@pytest.fixture(scope="session")
def dpwh_response() -> dict:
    if not DPWH_RESPONSE.exists():
        pytest.skip("DPWH's response for 24MC0100 not saved on this computer")
    return json.loads(DPWH_RESPONSE.read_text(encoding="utf-8"))


@pytest.fixture
def response_for(dpwh_response):
    """The real response as a file, under another contract ID when a test needs a project the
    current data doesn't know (every real project is in it), with any fields changed."""

    def make(contract_id: str = "24MC0100", **changes) -> bytes:
        data = copy.deepcopy(dpwh_response)
        data["data"]["contractId"] = contract_id
        data["data"].update(changes)
        return json.dumps(data).encode()

    return make


# 24MC0100's notice of award (a scan), the text the admin screen's OCR read from its pages, and
# the free AI's answer for that text: real, saved once (data/documents/, not committed).
NOTICE = Path(__file__).parents[3] / "data" / "documents" / "24MC0100"


@pytest.fixture(scope="session")
def notice() -> dict:
    """{"pdf": bytes, "pages": [OCR text per page], "answer": the AI's answer, "reader": model}"""
    files = [NOTICE / f"notice_of_award{s}" for s in (".pdf", ".ocr.json", ".reading.json")]
    if not all(f.exists() for f in files):
        pytest.skip("24MC0100's notice of award, its OCR text, or its reading not saved here")
    pdf, ocr, reading = files
    answer = json.loads(reading.read_text(encoding="utf-8"))
    return {
        "pdf": pdf.read_bytes(),
        "pages": json.loads(ocr.read_text(encoding="utf-8"))["pages"],
        "answer": answer["answer"],
        "reader": answer["reader"],
    }


class RecordedChain:
    """The AI, replaying its real answer for the notice of award: no request during tests."""

    def __init__(self, answer: dict, reader: str):
        self.answer, self.reader = answer, reader
        self.log: list[str] = []  # what became of each model, as the real chain keeps it

    def ask(self, system: str, user: str):
        if system.startswith("You review one public infrastructure project's record"):
            return copy.deepcopy(REVIEWED), self.reader
        return copy.deepcopy(self.answer), self.reader

    def look(self, system: str, text: str, pictures: list[bytes]):
        if system.startswith("You review one document"):
            return copy.deepcopy(PAGES), self.reader
        return copy.deepcopy(SEEN), self.reader


# The AI's review of 24MC0100's photos, as a model might answer: one finding naming a photo it was
# shown, and one naming a photo it wasn't.
SEEN = {
    "findings": [
        {"title": "A signboard names the project", "why": "The signboard shows the contract ID.",
         "photos": [1]},
        {"title": "Another place", "why": "This looks like another place.", "photos": [99]},
    ]
}  # fmt: skip

# The AI's review of a document, as a model might answer: one finding on a page it was shown, with
# a quote the page doesn't have (so the quote is dropped), and one on a page it wasn't shown.
PAGES = {
    "findings": [
        {"title": "No signature", "why": "The signature line is blank.", "page": 1,
         "quote": "words this page does not have",
         "fields": [{"path": "status", "value": "Completed"}]},
        {"title": "A page nobody saw", "why": "It isn't there.", "page": 99},
    ]
}  # fmt: skip

# DPWH's list of 24MC0100's photos, saved by an administrator in a browser (not committed).
PHOTO_LIST = Path(__file__).parents[3] / "data" / "raw" / "dpwh-api" / "2026-12-04"
PHOTOS = PHOTO_LIST / "24MC0100-images.json"


# The AI's review of 24MC0100's record, as a model might answer: one finding resting on the
# record's fields, one on a field it doesn't have, and one with a word of accusation.
REVIEWED = {
    "findings": [
        {"title": "Paid nothing on a completed project",
         "why": "The record says the project is completed, but the amount paid is zero.",
         "fields": [{"path": "status", "value": "Completed"},
                    {"path": "amountPaid", "value": "0"}]},
        {"title": "A missing permit",
         "why": "There is no building permit number.",
         "fields": [{"path": "permit_number", "value": "none"}]},
        {"title": "Overpriced works",
         "why": "The contractor overpriced the works.",
         "fields": [{"path": "status", "value": "Completed"}]},
    ]
}  # fmt: skip


class NoFetching:
    """Links aren't fetched during tests: a run reads only what an administrator uploaded."""

    def get(self, document):
        from ghostwatch_core.documents.fetch import Unavailable

        raise Unavailable("not fetched in tests")


@pytest.fixture
def drive(client):
    """What the admin's page does with a run: ask for the next step and do it until the run is
    done, handing over `ocr(k)` as page k's text. Returns the steps it was given."""

    def run(headers: dict, run_id: int, ocr) -> list[dict]:
        seen = []
        step = client.get(f"/staff/runs/{run_id}/next", headers=headers).json()
        while step.get("step") not in ("done", "stopped"):
            seen.append(step)
            base = f"/staff/runs/{run_id}"
            if step["step"] == "record":
                response = client.post(f"{base}/record", headers=headers)
            elif step["step"] == "review":
                response = client.post(f"{base}/review", headers=headers)
            elif step["step"] == "photos":
                jpeg = base64.b64encode(bytes([0xFF, 0xD8]) + b" a photo").decode()
                shown = {"pictures": [jpeg] * len(step["photos"])}
                response = client.post(f"{base}/photos", headers=headers, json=shown)
            elif step["step"] == "document":
                response = client.post(f"{base}/documents/{step['doc_type']}", headers=headers)
            elif step["step"] == "read_pages":
                pages = []
                for k in step["pages"]:  # the places in the document, from 0
                    picture = client.get(
                        f"{base}/documents/{step['doc_type']}/pages/{k}", headers=headers
                    )
                    assert picture.headers["content-type"] == "image/png"
                    pages.append(ocr(k))
                response = client.post(
                    f"{base}/documents/{step['doc_type']}/text",
                    headers=headers,
                    json={"pages": pages},
                )
            else:
                response = client.post(f"{base}/finish", headers=headers)
            assert response.status_code == 200, response.text
            step = response.json()
        return seen

    return run


@pytest.fixture
def offline(app, notice):
    """The app's runner with the AI's recorded answer and no fetching."""
    app.state.runner.chain = RecordedChain(notice["answer"], notice["reader"])
    app.state.runner.vision = app.state.runner.chain
    app.state.runner.fetcher = NoFetching()
    return app.state.runner


@pytest.fixture
def new_fetches(db):
    """Earlier fetches are finished, so the next one starts from none (a fetch carries on from an
    unfinished one)."""
    db.client.patch(
        f"{db.url}/rest/v1/fetches?id=gt.0",
        json={"stopped": "Done: a test"},
        headers={"Content-Profile": "test"},
    ).raise_for_status()


@pytest.fixture
def forget(db):
    """Takes projects out of the working set, so a fetch meets them as new (a project already in
    review or published is left as it is when fetched again)."""

    def drop(*contract_ids: str) -> None:
        for contract_id in contract_ids:
            db.client.delete(
                f"{db.url}/rest/v1/project_work?contract_id=eq.{contract_id}",
                headers={"Content-Profile": "test"},
            ).raise_for_status()

    return drop


@pytest.fixture
def fetch_in(client, accounts, new_fetches):
    """What the browser tool does with a project's record: start a fetch (once), then send each
    record DPWH answered, as received. Returns the API's response."""
    key: dict = {}

    def send(contract_id: str, answer: bytes, **summary):
        admin = {"Authorization": f"Bearer {accounts['tokens']['administrator']}"}
        if not key:
            started = client.post("/staff/dpwh/fetches", headers=admin).json()
            key["X-GhostWatch-Fetch-Key"] = started["key"]
        body = {"summary": {"contractId": contract_id, **summary}, "answer": answer.decode()}
        return client.post("/dpwh/fetch/record", headers=key, json=body)

    def photos(contract_id: str, images: list):
        body = {"contract_id": contract_id, "images": images}
        return client.post("/dpwh/fetch/photos", headers=key, json=body)

    send.photos = photos
    return send


@pytest.fixture
def run_project(
    client, accounts, offline, response_for, notice, drive, fetch_in, db, forget, seed_published
):
    """Import the real 24MC0100 under `contract_id`, upload its real notice of award, run it the
    way the admin's page does (the real OCR text, the AI's real answer), and return the steps."""

    def run(contract_id: str) -> list[dict]:
        admin = {"Authorization": f"Bearer {accounts['tokens']['administrator']}"}
        forget(contract_id)
        # The map's data has the project, unlike this record: it is fetched as a changed one.
        seed_published(contract_id, "x")
        assert fetch_in(contract_id, response_for(contract_id)).status_code == 200
        if not PHOTOS.exists():
            pytest.skip("24MC0100's photo list isn't saved here")
        listed = json.loads(PHOTOS.read_text(encoding="utf-8-sig"))["data"]["images"]
        assert fetch_in.photos(contract_id, listed).json()["kept"] == len(listed)
        pdf = {"file": ("noa.pdf", notice["pdf"], "application/pdf")}
        url = f"/staff/projects/{contract_id}/documents/notice_of_award"
        assert client.post(url, headers=admin, files=pdf).status_code == 200
        queued = client.post(
            "/staff/projects/run", headers=admin, json={"contract_ids": [contract_id]}
        )
        assert queued.json() == {"queued": 1}
        taken = client.post("/staff/runs/take", headers=admin).json()["run"]
        while taken and taken["contract_id"] != contract_id:  # an older run first
            drive(admin, taken["run_id"], lambda k: "")
            taken = client.post("/staff/runs/take", headers=admin).json()["run"]
        assert taken["contract_id"] == contract_id
        pages = notice["pages"]
        return drive(admin, taken["run_id"], lambda k: pages[k] if k < len(pages) else "")

    return run


@pytest.fixture(scope="session")
def db() -> Supabase:
    # Emptied at the start, rows and photos together, so what a run leaves behind stays
    # consistent (the web app's browser tests read it).
    test = Supabase(settings(), schema="test")
    test.rpc("reset", {})
    # The working set too (the fetch tests and the browser tests leave projects in it, and every
    # list of it is read whole): its runs and steps go with it.
    test.client.delete(
        f"{test.url}/rest/v1/project_work?contract_id=not.is.null",
        headers={"Content-Profile": "test"},
    ).raise_for_status()
    # And the projects published by an earlier run (their sites go with them).
    test.client.delete(
        f"{test.url}/rest/v1/projects?contract_id=not.is.null",
        headers={"Content-Profile": "test"},
    ).raise_for_status()
    test.client.delete(
        f"{test.url}/rest/v1/map_builds?id=gt.0", headers={"Content-Profile": "test"}
    ).raise_for_status()
    for bucket in (ORIGINALS, PUBLISHED):
        test.remove(bucket, test.files(bucket, "test"))
    overlay = read_overlay(test)  # the files a build left, as its list names them
    if overlay:
        test.remove("map-test", [*overlay["files"], "overlay.json"])
    return test


@pytest.fixture
def seed_published(db):
    """Make `contract_id` a published project of the map's data, with this fingerprint as the one
    its record was published with: a fetched record is judged against it (A19)."""

    def seed(contract_id: str, fingerprint: str) -> None:
        now = dt.datetime.now(dt.UTC).isoformat()
        db.client.post(
            f"{db.url}/rest/v1/projects",
            json=[
                {
                    "contract_id": contract_id,
                    "source": "huggingface",
                    "fingerprint": fingerprint,
                    "retrieved_at": now,
                    "published_at": now,
                    "published_fingerprint": fingerprint,
                    "published_retrieved_at": now,
                }
            ],
            headers={
                "Content-Profile": "test",
                "Prefer": "resolution=merge-duplicates,return=minimal",
            },
        ).raise_for_status()

    return seed


@pytest.fixture(autouse=True)
def no_email(db, monkeypatch) -> list[str]:
    """Tests never send email (ADR 0037): an invite creates the account as Supabase would,
    without mailing it. Returns the addresses that would have been emailed."""
    sent: list[str] = []

    def invite_by_email(email: str, redirect_to: str) -> str:
        user_id, _ = db.invite_link(email, redirect_to)
        sent.append(email)
        return user_id

    monkeypatch.setattr(db, "invite_by_email", invite_by_email)
    return sent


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
    """Throwaway accounts, signed in for real: an reviewer, an administrator, and someone who
    isn't staff. Deleted (with anything invited during the run) at the end."""
    s = settings()
    created: list[str] = []
    tokens: dict[str, str] = {}
    ids: dict[str, str] = {}
    for name in ("reviewer", "administrator", "outsider"):
        email = f"gw-test-{name}-{secrets.token_hex(4)}@example.com"
        # Random, and meeting the password rules (ADR 0036): a capital, a small letter, a number,
        # and a symbol.
        password = f"Gw#{secrets.token_urlsafe(18)}9a"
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
