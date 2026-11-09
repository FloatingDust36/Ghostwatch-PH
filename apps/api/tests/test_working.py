"""Import, run, review, and publish from the admin screen (spec: docs/specs/A17-import-run-publish.md,
criteria 1, 2, 6, 7). A run is finished here by calling the database directly; runs driven step
by step are tested in test_runs.py.
"""

import copy
import json
import secrets
from pathlib import Path

import httpx
from ghostwatch_api.settings import settings
from ghostwatch_core.dpwh import fingerprint, flatten

SAMPLE = json.loads(
    (Path(__file__).parents[3] / "packages/core/tests/dpwh_sample.json").read_text("utf-8")
)


def as_(accounts, name: str) -> dict:
    return {"Authorization": f"Bearer {accounts['tokens'][name]}"}


def response_for(contract_id: str, **changes) -> bytes:
    data = copy.deepcopy(SAMPLE)
    data["data"]["contractId"] = contract_id
    data["data"].update(changes)
    return json.dumps(data).encode()


def new_id() -> str:
    return f"T{secrets.token_hex(3).upper()}"


def import_(client, accounts, *files: tuple[str, bytes]) -> list:
    response = client.post(
        "/staff/projects/import",
        headers=as_(accounts, "administrator"),
        files=[("file", (name, data, "application/json")) for name, data in files],
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_only_administrators_import_run_and_publish(client, accounts):
    assert client.get("/staff/projects").status_code == 401
    assert client.get("/staff/projects", headers=as_(accounts, "outsider")).status_code == 403
    assert client.get("/staff/projects", headers=as_(accounts, "investigator")).status_code == 200
    staff = as_(accounts, "investigator")
    files = [("file", ("a.json", response_for(new_id()), "application/json"))]
    assert client.post("/staff/projects/import", headers=staff, files=files).status_code == 403
    ids = {"contract_ids": ["24MC0100"]}
    assert client.post("/staff/projects/add", headers=staff, json=ids).status_code == 403
    assert client.post("/staff/projects/run", headers=staff, json=ids).status_code == 403
    assert client.post("/staff/projects/24MC0100/publish", headers=staff).status_code == 403


def test_imports_are_kept_compared_and_refused_with_a_reason(client, accounts, db, rows):
    # The current data knows the sample project as the sample has it.
    db.rpc(
        "load_known_projects",
        {"p_rows": [{"contract_id": "TEST0026", "fingerprint": fingerprint(flatten(SAMPLE))}],
         "p_snapshot_id": "test"},
    )  # fmt: skip
    fresh = new_id()
    results = import_(
        client,
        accounts,
        ("same.json", json.dumps(SAMPLE).encode()),
        ("moved.json", response_for("TEST0026", status="On-Going", progress=80)),
        ("new.json", response_for(fresh)),
        ("list.json", json.dumps({"code": "SUCCESS", "data": [{"contractId": "X"}]}).encode()),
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

    listed = client.get("/staff/projects", headers=as_(accounts, "investigator")).json()
    mine = next(p for p in listed["projects"] if p["contract_id"] == fresh)
    assert mine["state"] == "ready" and mine["comparison"] == "new"


def test_a_project_runs_is_reviewed_and_published(client, accounts, db, rows):
    admin = as_(accounts, "administrator")
    fresh = new_id()
    import_(client, accounts, ("new.json", response_for(fresh)))
    added = client.post(
        "/staff/projects/add", headers=admin, json={"contract_ids": ["ZZ000000"]}
    ).json()
    assert added == {"added": [], "unknown": ["ZZ000000"]}

    assert client.post(f"/staff/projects/{fresh}/publish", headers=admin).status_code == 409
    assert client.post(
        "/staff/projects/run", headers=admin, json={"contract_ids": [fresh]}
    ).json() == {"queued": 1}
    opened = client.get(f"/staff/projects/{fresh}", headers=admin).json()
    assert opened["state"] == "queued" and opened["run"]["state"] == "queued"

    # What a run writes, in short.
    run_id = opened["run"]["id"]
    db.rpc(
        "add_run_step",
        {"p_run_id": run_id, "p_position": 1, "p_name": "Read the record", "p_status": "done",
         "p_summary": "Imported record: a project not in the current data", "p_detail": {}},
    )  # fmt: skip
    flag = {
        "code": "budget_zero",
        "component": None,
        "field": "budget",
        "value": "0",
        "found": None,
    }
    entry = {
        "format": 1,
        "record": {"contract_id": fresh, "description": "A test project", "red_flags": [flag]},
        "row": {"award": 1.0, "red_flags": ["budget_zero"], "band": 1,
                "category_group": "Roads", "status": "Completed"},
        "sites": [],
    }  # fmt: skip
    document = {"doc_type": "notice_of_award", "url": "https://dcs.infrawatch.ph/x.pdf",
                "status": "read", "reader": "test/model", "facts": {}, "red_flags": []}  # fmt: skip
    blocked = {"doc_type": "advertisement", "url": "https://www.dpwh.gov.ph/x.pdf",
               "status": "not_fetched"}  # fmt: skip
    db.rpc(
        "finish_run",
        {"p_run_id": run_id, "p_draft": {"entry": entry, "documents": [document, blocked]},
         "p_error": None},
    )  # fmt: skip

    staff = as_(accounts, "investigator")
    key = "budget_zero::budget"
    reviewed = client.post(
        f"/staff/projects/{fresh}/reviews", headers=staff,
        json={"flag_key": key, "status": "reviewed", "note": "Budget missing in the source."},
    )  # fmt: skip
    assert reviewed.status_code == 200
    opened = client.get(f"/staff/projects/{fresh}", headers=staff).json()
    assert opened["state"] == "draft"
    assert [s["name"] for s in opened["run"]["steps"]] == ["Read the record"]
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
    assert shown[0]["entry"]["row"]["band"] == 1
    findings = httpx.get(
        f"{public.supabase_url}/rest/v1/document_findings?contract_id=eq.{fresh}", headers=anon
    ).json()
    assert [f["doc_type"] for f in findings] == ["notice_of_award"]  # not the unfetched one
    actions = [a["action"] for a in rows("audit_log", "select=action&order=id.desc&limit=5")]
    assert "publish_project" in actions and "review_flag" in actions


def test_a_document_can_be_uploaded_for_a_blocked_link(client, accounts, rows):
    admin = as_(accounts, "administrator")
    fresh = new_id()
    import_(client, accounts, ("new.json", response_for(fresh)))
    url = f"/staff/projects/{fresh}/documents/notice_of_award"
    not_pdf = {"file": ("x.pdf", b"hello", "application/pdf")}
    assert client.post(url, headers=admin, files=not_pdf).status_code == 422
    pdf = {"file": ("noa.pdf", b"%PDF-1.4 test", "application/pdf")}
    assert client.post(url, headers=admin, files=pdf).status_code == 200
    opened = client.get(f"/staff/projects/{fresh}", headers=admin).json()
    assert opened["uploaded_documents"] == ["notice_of_award"]
