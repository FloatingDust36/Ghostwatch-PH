"""Import, run, review, and publish from the admin screen (spec: docs/specs/A17-import-run-publish.md,
criteria 1, 2, 6, 7), with DPWH's real response for 24MC0100 and a real run (conftest.py). Runs
driven step by step are tested in test_runs.py.
"""

import hashlib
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
    ids = {"contract_ids": ["24MC0100"]}
    assert client.post("/staff/projects/run", headers=staff, json=ids).status_code == 403
    assert client.post("/staff/projects/24MC0100/publish", headers=staff).status_code == 403


def test_a_fetched_record_joins_the_list_only_if_new_or_changed_and_says_what(
    client, accounts, db, rows, dpwh_response, response_for, fetch_in, forget
):
    forget("24MC0100")
    # The current data knows 24MC0100 as DPWH's response has it.
    db.rpc(
        "load_known_projects",
        {"p_rows": [{"contract_id": "24MC0100", "fingerprint": fingerprint(flatten(dpwh_response))}],
         "p_snapshot_id": "test"},
    )  # fmt: skip
    fresh = new_id()
    sha = hashlib.sha256(json.dumps(dpwh_response).encode()).hexdigest()
    before = len(rows("imports", f"select=id&sha256=eq.{sha}"))
    same = fetch_in("24MC0100", json.dumps(dpwh_response).encode())
    moved = fetch_in("24MC0100", response_for("24MC0100", status="On-Going", progress=80))
    new = fetch_in(fresh, response_for(fresh))
    assert same.json()["comparison"] == "unchanged"
    assert moved.json()["comparison"] == "changed" and new.json()["comparison"] == "new"
    assert moved.json()["changes"] and new.json()["changes"] == ["New to the map"]
    for answer in (
        fetch_in(fresh, json.dumps({"code": "SUCCESS", "data": [dpwh_response["data"]]}).encode()),
        fetch_in(fresh, b"PNG not json"),
        fetch_in("OTHER1", response_for(fresh)),  # another project than its summary says
    ):
        assert answer.status_code == 422

    listed = client.get("/staff/projects", headers=as_(accounts, "administrator")).json()
    by_id = {p["contract_id"]: p for p in listed["projects"]}
    assert by_id[fresh]["comparison"] == "new" and by_id[fresh]["changes"] == ["New to the map"]
    assert by_id[fresh]["state"] == "ready"

    # The comparison: a project the map has shows both sides and where they differ; a new one has
    # only DPWH's.
    head = as_(accounts, "administrator")
    both = client.get("/staff/projects/24MC0100/comparison", headers=head).json()
    assert both["on_map"] and both["map"] and both["dpwh"]
    assert {"status", "progress"} <= set(both["differs"])
    assert both["map"]["status"] != both["dpwh"]["status"]
    only = client.get(f"/staff/projects/{fresh}/comparison", headers=head).json()
    assert only["on_map"] is False and only["map"] is None and only["differs"] == []
    assert client.get("/staff/projects/NOSUCH1/comparison", headers=head).status_code == 404
    # The fetched JSON of a project, to read in a tab: DPWH's answer, indented.
    shown = client.get(f"/staff/projects/{fresh}/record", headers=head)
    assert shown.status_code == 200 and shown.headers["content-type"].startswith("application/json")
    assert shown.json()["data"]["contractId"] == fresh
    assert client.get("/staff/projects/NOSUCH1/record", headers=head).status_code == 404
    moved_fields = {c.split(":")[0] for c in by_id["24MC0100"]["changes"]}
    assert {"status", "progress"} <= moved_fields
    # DPWH has since moved all twelve components' points: said with the count, beside the values.
    assert "component locations: 12 of 12 differ" in by_id["24MC0100"]["changes"]
    assert all(": " in c for c in by_id["24MC0100"]["changes"])
    # The unchanged answer was only counted: it is kept nowhere.
    assert len(rows("imports", f"select=id&sha256=eq.{sha}")) == before  # the unchanged one: none
    stored = rows("imports", f"select=storage_path&contract_id=eq.{fresh}")[0]["storage_path"]
    assert stored.startswith("test/")
    body = db.client.get(f"{db.url}/storage/v1/object/imports/{stored}")
    assert body.content == response_for(fresh)  # byte for byte
    latest = client.get("/staff/dpwh/fetches/latest", headers=as_(accounts, "administrator")).json()
    assert (latest["checked"], latest["new"], latest["changed"], latest["unchanged"]) == (
        3,
        1,
        1,
        1,
    )


def test_a_project_runs_is_reviewed_published_and_comes_back_when_dpwh_changes_it(
    client, accounts, rows, run_project, fetch_in, response_for, drive, notice
):
    admin = as_(accounts, "administrator")
    fresh = new_id()
    run_project(fresh)
    staff = admin

    def pending() -> int:
        listed = client.get("/staff/projects", headers=admin).json()["projects"]
        return next(p["pending"] for p in listed if p["contract_id"] == fresh)

    # The draft lists what is still to be marked: the red flags, the AI's finding, the satellite
    # check (each marked one is no longer pending; a project with none left is ready to publish).
    to_mark = pending()
    assert to_mark >= 3
    key = "location_mismatch:6:components[].province"  # labelled CAPIZ, in Cotabato
    reviewed = client.post(
        f"/staff/projects/{fresh}/reviews", headers=staff,
        json={"flag_key": key, "status": "reviewed", "note": "Labelled CAPIZ; it is in Cotabato."},
    )  # fmt: skip
    assert reviewed.status_code == 200
    assert pending() == to_mark - 1
    opened = client.get(f"/staff/projects/{fresh}", headers=staff).json()
    assert opened["state"] == "draft"
    assert opened["reviews"][key]["status"] == "reviewed"

    # The AI's review of the record: only the finding resting on the record's own fields is kept
    # (the one citing a field it doesn't have, and the one with a word of accusation, are not).
    ai = opened["draft"]["entry"]["record"]["ai_review"]
    assert [f["title"] for f in ai] == ["Paid nothing on a completed project"]
    assert ai[0]["key"] == "ai:1"
    assert {f["path"] for f in ai[0]["fields"]} == {"status", "amountPaid"}
    reviewed_ai = client.post(
        f"/staff/projects/{fresh}/reviews", headers=staff,
        json={"flag_key": "ai:1", "status": "reviewed", "note": "Checked: nothing paid yet."},
    )  # fmt: skip
    assert reviewed_ai.status_code == 200
    assert pending() == to_mark - 2
    satellite = opened["draft"]["entry"]["record"]["satellite"]
    assert satellite["key"] == "sat:1" and satellite["change"] == "visible"
    assert satellite["before"]["date"] < satellite["after"]["date"]

    # Nothing is public before Publish.
    public = settings()
    anon = {"apikey": public.supabase_publishable_key, "Accept-Profile": "test"}
    read = f"{public.supabase_url}/rest/v1/published_projects?contract_id=eq.{fresh}"
    assert httpx.get(read, headers=anon).json() == []

    assert client.post(f"/staff/projects/{fresh}/publish", headers=admin).json() == {
        "status": "published"
    }
    shown = httpx.get(read, headers=anon).json()
    # The AI's finding an administrator checked is on the public card.
    assert [f["key"] for f in shown[0]["entry"]["record"]["ai_review"]] == ["ai:1"]
    # The satellite check wasn't marked as holding up: it stays in the draft.
    assert shown[0]["entry"]["record"]["satellite"] is None
    assert shown[0]["entry"]["row"]["band"] == 1  # one kind of red flag
    assert shown[0]["entry"]["row"]["award"] == 2885000.01
    findings = httpx.get(
        f"{public.supabase_url}/rest/v1/document_findings?contract_id=eq.{fresh}", headers=anon
    ).json()
    assert "notice_of_award" in [f["doc_type"] for f in findings]
    actions = [a["action"] for a in rows("audit_log", "select=action&order=id.desc&limit=5")]
    assert "publish_project" in actions and "review_flag" in actions

    # Fetched again as published: nothing new, and it stays published.
    again = fetch_in(fresh, response_for(fresh)).json()
    assert again["comparison"] == "unchanged"
    assert client.get(f"/staff/projects/{fresh}", headers=admin).json()["state"] == "published"

    # DPWH changes it: it is back in the list, measured against what was published, while the
    # map still shows the published card.
    moved = fetch_in(fresh, response_for(fresh, status="Terminated")).json()
    assert moved["comparison"] == "changed"
    assert [c.split(":")[0] for c in moved["changes"]] == ["status"]
    assert moved["changes"][0].endswith(" → Terminated")
    back = client.get(f"/staff/projects/{fresh}", headers=admin).json()
    assert back["state"] == "ready" and back["draft"] is None
    beside = client.get(f"/staff/projects/{fresh}/comparison", headers=admin).json()
    assert beside["differs"] == ["status"]
    assert httpx.get(read, headers=anon).json() == shown

    # Its new draft starts unmarked: nothing marked on the old one carries over.
    queued = client.post("/staff/projects/run", headers=admin, json={"contract_ids": [fresh]})
    assert queued.json() == {"queued": 1}
    taken = client.post("/staff/runs/take", headers=admin).json()["run"]
    while taken and taken["contract_id"] != fresh:
        drive(admin, taken["run_id"], lambda k: "")
        taken = client.post("/staff/runs/take", headers=admin).json()["run"]
    pages = notice["pages"]
    drive(admin, taken["run_id"], lambda k: pages[k] if k < len(pages) else "")
    redrafted = client.get(f"/staff/projects/{fresh}", headers=admin).json()
    assert redrafted["state"] == "draft" and redrafted["reviews"] == {}
    first = redrafted["run"]["steps"][0]
    assert first["detail"]["changes"] == moved["changes"]


def test_a_document_can_be_uploaded_for_a_blocked_link(
    client, accounts, response_for, notice, fetch_in
):
    admin = as_(accounts, "administrator")
    fresh = new_id()
    assert fetch_in(fresh, response_for(fresh)).status_code == 200
    url = f"/staff/projects/{fresh}/documents/notice_of_award"
    not_pdf = {"file": ("x.pdf", b"hello", "application/pdf")}
    assert client.post(url, headers=admin, files=not_pdf).status_code == 422
    pdf = {"file": ("noa.pdf", notice["pdf"], "application/pdf")}
    assert client.post(url, headers=admin, files=pdf).status_code == 200
    opened = client.get(f"/staff/projects/{fresh}", headers=admin).json()
    assert opened["uploaded_documents"] == ["notice_of_award"]
