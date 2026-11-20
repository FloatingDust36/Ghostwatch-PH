"""Import, run, review, and publish from the admin screen (spec: docs/specs/A17-import-run-publish.md,
criteria 1, 2, 6, 7), with DPWH's real response for 24MC0100 and a real run (conftest.py). Runs
driven step by step are tested in test_runs.py.
"""

import json
import secrets

import httpx
from ghostwatch_api.settings import settings
from ghostwatch_core.dpwh import fingerprint, flatten


def as_(accounts, name: str) -> dict:
    return {"Authorization": f"Bearer {accounts['tokens'][name]}"}


def new_id() -> str:
    """A contract ID the current data doesn't have, for importing 24MC0100 as a new project."""
    return f"T{secrets.token_hex(3).upper()}"


def import_(client, accounts, *files: tuple[str, bytes]) -> list:
    response = client.post(
        "/staff/projects/import",
        headers=as_(accounts, "administrator"),
        files=[("file", (name, data, "application/json")) for name, data in files],
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_only_administrators_see_import_run_review_and_publish(client, accounts, response_for):
    assert client.get("/staff/projects").status_code == 401
    assert client.get("/staff/projects", headers=as_(accounts, "outsider")).status_code == 403
    staff = as_(accounts, "reviewer")
    assert client.get("/staff/projects", headers=staff).status_code == 403  # ADR 0048
    assert client.get("/staff/projects/24MC0100", headers=staff).status_code == 403
    review = {"flag_key": "x", "status": "reviewed"}
    assert (
        client.post("/staff/projects/24MC0100/reviews", headers=staff, json=review).status_code
        == 403
    )
    fact = {"doc_type": "notice_of_award", "fact": "contractor", "verdict": "right"}
    assert (
        client.post("/staff/projects/24MC0100/facts", headers=staff, json=fact).status_code == 403
    )
    files = [("file", ("a.json", response_for(new_id()), "application/json"))]
    assert client.post("/staff/projects/import", headers=staff, files=files).status_code == 403
    ids = {"contract_ids": ["24MC0100"]}
    assert client.post("/staff/projects/add", headers=staff, json=ids).status_code == 403
    assert client.post("/staff/projects/run", headers=staff, json=ids).status_code == 403
    assert client.post("/staff/projects/24MC0100/publish", headers=staff).status_code == 403


def test_imports_are_kept_compared_and_refused_with_a_reason(
    client, accounts, db, rows, dpwh_response, response_for
):
    # The current data knows 24MC0100 as DPWH's response has it.
    db.rpc(
        "load_known_projects",
        {"p_rows": [{"contract_id": "24MC0100", "fingerprint": fingerprint(flatten(dpwh_response))}],
         "p_snapshot_id": "test"},
    )  # fmt: skip
    fresh = new_id()
    results = import_(
        client,
        accounts,
        ("same.json", json.dumps(dpwh_response).encode()),
        ("moved.json", response_for("24MC0100", status="On-Going", progress=80)),
        ("new.json", response_for(fresh)),
        ("list.json", json.dumps({"code": "SUCCESS", "data": [dpwh_response["data"]]}).encode()),
        ("photo.json", b"\x89PNG not json"),
    )
    assert [r.get("comparison") or r["error"] for r in results] == [
        "unchanged",
        "changed",
        "new",
        "Not a DPWH project: its data is a list: save one project's page, not a list page.",
        "Not a JSON file.",
    ]
    kept = rows("imports", f"select=storage_path,sha256&contract_id=eq.{fresh}")
    assert len(kept) == 1 and kept[0]["storage_path"].startswith("test/")
    stored = db.client.get(f"{db.url}/storage/v1/object/imports/{kept[0]['storage_path']}")
    assert stored.content == response_for(fresh)  # byte for byte

    listed = client.get("/staff/projects", headers=as_(accounts, "administrator")).json()
    mine = next(p for p in listed["projects"] if p["contract_id"] == fresh)
    assert mine["state"] == "ready" and mine["comparison"] == "new"


def test_a_project_runs_is_reviewed_and_published(client, accounts, rows, run_project):
    admin = as_(accounts, "administrator")
    added = client.post(
        "/staff/projects/add", headers=admin, json={"contract_ids": ["ZZ000000"]}
    ).json()
    assert added == {"added": [], "unknown": ["ZZ000000"]}

    fresh = new_id()
    run_project(fresh)
    staff = admin
    key = "location_mismatch:6:components[].province"  # labelled CAPIZ, in Cotabato
    reviewed = client.post(
        f"/staff/projects/{fresh}/reviews", headers=staff,
        json={"flag_key": key, "status": "reviewed", "note": "Labelled CAPIZ; it is in Cotabato."},
    )  # fmt: skip
    assert reviewed.status_code == 200
    opened = client.get(f"/staff/projects/{fresh}", headers=staff).json()
    assert opened["state"] == "draft"
    assert opened["reviews"][key]["status"] == "reviewed"

    # Nothing is public before Publish.
    public = settings()
    anon = {"apikey": public.supabase_publishable_key, "Accept-Profile": "test"}
    read = f"{public.supabase_url}/rest/v1/published_projects?contract_id=eq.{fresh}"
    assert httpx.get(read, headers=anon).json() == []

    assert client.post(f"/staff/projects/{fresh}/publish", headers=admin).json() == {
        "status": "published"
    }
    shown = httpx.get(read, headers=anon).json()
    assert shown[0]["entry"]["row"]["band"] == 1  # one kind of red flag
    assert shown[0]["entry"]["row"]["award"] == 2885000.01
    findings = httpx.get(
        f"{public.supabase_url}/rest/v1/document_findings?contract_id=eq.{fresh}", headers=anon
    ).json()
    assert "notice_of_award" in [f["doc_type"] for f in findings]
    actions = [a["action"] for a in rows("audit_log", "select=action&order=id.desc&limit=5")]
    assert "publish_project" in actions and "review_flag" in actions


def test_a_document_can_be_uploaded_for_a_blocked_link(client, accounts, response_for, notice):
    admin = as_(accounts, "administrator")
    fresh = new_id()
    import_(client, accounts, ("new.json", response_for(fresh)))
    url = f"/staff/projects/{fresh}/documents/notice_of_award"
    not_pdf = {"file": ("x.pdf", b"hello", "application/pdf")}
    assert client.post(url, headers=admin, files=not_pdf).status_code == 422
    pdf = {"file": ("noa.pdf", notice["pdf"], "application/pdf")}
    assert client.post(url, headers=admin, files=pdf).status_code == 200
    opened = client.get(f"/staff/projects/{fresh}", headers=admin).json()
    assert opened["uploaded_documents"] == ["notice_of_award"]
