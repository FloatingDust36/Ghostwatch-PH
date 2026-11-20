"""Fetching from DPWH in an administrator's own browser (ADR 0050; A17 spec item 1). The tool on
DPWH's page is played here: it sends a list page's summaries, then the whole records it is told
to fetch. GhostWatch itself never asks DPWH for anything."""

import json
import secrets


def as_(accounts, name: str) -> dict:
    return {"Authorization": f"Bearer {accounts['tokens'][name]}"}


def summary(contract_id: str, **changes) -> dict:
    """A list page's entry, as DPWH's /projects?page=… gives it."""
    return {
        "contractId": contract_id, "description": "ROAD", "category": "Roads",
        "status": "Completed", "budget": 1000000, "progress": 100, "isLive": False,
        "reportCount": 0, "location": {"province": "Cebu 4th DEO", "region": "Region VII"},
    } | changes  # fmt: skip


def test_only_administrators_start_a_fetch_and_only_its_key_works(client, accounts):
    reviewer = as_(accounts, "reviewer")
    assert client.post("/staff/dpwh/fetches", headers=reviewer).status_code == 403
    started = client.post("/staff/dpwh/fetches", headers=as_(accounts, "administrator")).json()
    assert len(started["key"]) >= 30 and started["fetch_id"]
    assert client.get("/dpwh/fetch").status_code == 401
    wrong = {"X-GhostWatch-Fetch-Key": "not-the-key"}
    assert client.get("/dpwh/fetch", headers=wrong).status_code == 401
    mine = client.get("/dpwh/fetch", headers={"X-GhostWatch-Fetch-Key": started["key"]}).json()
    assert mine["id"] == started["fetch_id"] and "key_hash" not in mine


def test_a_fetch_asks_only_for_new_and_changed_projects_and_imports_them(
    client, accounts, db, rows, response_for
):
    admin = as_(accounts, "administrator")
    key = {
        "X-GhostWatch-Fetch-Key": client.post("/staff/dpwh/fetches", headers=admin).json()["key"]
    }
    known, fresh = "24MC0100", f"T{secrets.token_hex(3).upper()}"
    db.rpc(
        "load_known_projects",
        {"p_rows": [{"contract_id": known, "fingerprint": "x"}], "p_snapshot_id": "test"},
    )
    page = {"page": 1, "total_pages": 2, "total_projects": 3,
            "projects": [summary(known), summary(fresh)]}  # fmt: skip
    first = client.post("/dpwh/fetch/page", headers=key, json=page).json()
    # The map knows 24MC0100: its summary becomes the baseline. The other is new.
    assert first["fetch"] == [fresh]

    # Fetched whole and sent in: imported like a saved file, and its summary remembered.
    answer = response_for(fresh).decode()
    imported = client.post(
        "/dpwh/fetch/record", headers=key, json={"summary": summary(fresh), "answer": answer}
    )
    assert imported.status_code == 200 and imported.json()["comparison"] == "new"
    listed = client.get("/staff/projects", headers=admin).json()["projects"]
    assert fresh in [p["contract_id"] for p in listed]

    # The next fetch: nothing new; the known one changed its progress; a livestream is no change.
    again = {
        **page,
        "page": 2,
        "projects": [summary(known, progress=90), summary(fresh, isLive=True)],
    }
    assert client.post("/dpwh/fetch/page", headers=key, json=again).json()["fetch"] == [known]

    # Page 2 seen again (carrying on after a stop) isn't counted twice.
    client.post("/dpwh/fetch/page", headers=key, json=again)

    # A record for another project than its summary is refused.
    wrong = {"summary": summary(known), "answer": answer}
    assert client.post("/dpwh/fetch/record", headers=key, json=wrong).status_code == 422

    stopped = client.post("/dpwh/fetch/stop", headers=key, json={"reason": "End of the list"})
    assert stopped.status_code == 200
    latest = client.get("/staff/dpwh/fetches/latest", headers=admin).json()
    assert latest["read"] == 4 and latest["new"] == 1 and latest["changed"] == 1
    assert latest["imported"] == 1 and latest["last_page"] == 2
    assert latest["stopped"] == "End of the list"
    assert json.loads(json.dumps(latest))  # nothing secret in it
    assert "key_hash" not in latest
    started = [a for a in rows("audit_log", "select=action") if a["action"] == "start_fetch"]
    assert started
