"""Fetching from DPWH, one button (ADRs 0053, 0054; A17 spec item 1). The page's loop is played
here: it sends a list page's contract IDs, then each record DPWH answered through the site's
Worker. The API itself never asks DPWH for anything."""

import hashlib
import json
import secrets

from ghostwatch_core.dpwh import fingerprint, flatten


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


def test_a_fetch_reads_ids_and_the_records_decide_what_joins_the_list(
    client, accounts, db, rows, dpwh_response, response_for, new_fetches
):
    admin = as_(accounts, "administrator")
    key = {
        "X-GhostWatch-Fetch-Key": client.post("/staff/dpwh/fetches", headers=admin).json()["key"]
    }
    known, fresh = "24MC0100", f"T{secrets.token_hex(3).upper()}"
    db.rpc(
        "load_known_projects",
        {"p_rows": [{"contract_id": known, "fingerprint": fingerprint(flatten(dpwh_response))}],
         "p_snapshot_id": "test"},
    )  # fmt: skip
    page = {"page": 1, "total_pages": 2, "total_projects": 3,
            "projects": [summary(known), summary(fresh)]}  # fmt: skip
    # Every ID not checked before is to be fetched (order is not guaranteed).
    first = client.post("/dpwh/fetch/page", headers=key, json=page).json()
    assert set(first["fetch"]) == {known, fresh}
    # The one the map hasn't got is likely to differ: fetched first.
    assert first["likely"] == [fresh]

    # The records decide: the map's own record is unchanged (counted, not listed); the other is new.
    sha = hashlib.sha256(json.dumps(dpwh_response).encode()).hexdigest()
    before = len(rows("imports", f"select=id&sha256=eq.{sha}"))
    sent = client.post("/dpwh/fetch/record", headers=key,
                       json={"summary": summary(known), "answer": json.dumps(dpwh_response)})  # fmt: skip
    assert sent.json()["comparison"] == "unchanged"
    assert len(rows("imports", f"select=id&sha256=eq.{sha}")) == before  # kept nowhere
    answer = response_for(fresh).decode()
    new = client.post(
        "/dpwh/fetch/record", headers=key, json={"summary": summary(fresh), "answer": answer}
    )
    assert new.status_code == 200 and new.json()["comparison"] == "new"
    listed = client.get("/staff/projects", headers=admin).json()["projects"]
    assert fresh in [p["contract_id"] for p in listed]

    # Page 2: the two already checked by this fetch are not fetched twice (they are `done`); an ID
    # not checked yet is still to be fetched.
    other = f"T{secrets.token_hex(3).upper()}"
    again = {
        **page,
        "page": 2,
        "projects": [summary(known, progress=90), summary(fresh, isLive=True), summary(other)],
    }
    second = client.post("/dpwh/fetch/page", headers=key, json=again).json()
    assert second["fetch"] == [other] and second["done"] == 2

    # A project already in review or published is left as it is when fetched again (it must not
    # go back to "ready").
    db.client.patch(
        f"{db.url}/rest/v1/working_projects?contract_id=eq.{fresh}",
        json={"state": "draft"},
        headers={"Content-Profile": db.schema, "Accept-Profile": db.schema},
    )
    again_sent = client.post(
        "/dpwh/fetch/record", headers=key, json={"summary": summary(fresh), "answer": answer}
    )
    assert again_sent.json()["comparison"] == "unchanged" and again_sent.json()["kept"] == "draft"
    state = rows("working_projects", f"select=state&contract_id=eq.{fresh}")[0]["state"]
    assert state == "draft"
    # Page 2 seen again (carrying on after a stop) isn't counted twice.
    client.post("/dpwh/fetch/page", headers=key, json=again)

    stopped = client.post("/dpwh/fetch/stop", headers=key, json={"reason": "End of the list"})
    assert stopped.status_code == 200
    latest = client.get("/staff/dpwh/fetches/latest", headers=admin).json()
    assert latest["read"] == 5 and latest["checked"] == 3
    assert (latest["new"], latest["changed"], latest["unchanged"], latest["imported"]) == (
        1,
        0,
        2,
        1,
    )
    assert latest["last_page"] == 2 and latest["stopped"] == "End of the list"
    assert "key_hash" not in latest
    started = [a for a in rows("audit_log", "select=action") if a["action"] == "start_fetch"]
    assert started


def test_a_resumed_fetch_carries_on_and_keeps_the_pages_progress(
    client, accounts, db, rows, response_for, new_fetches
):
    admin = as_(accounts, "administrator")

    def start() -> dict:
        started = client.post("/staff/dpwh/fetches", headers=admin).json()
        return {"X-GhostWatch-Fetch-Key": started["key"]}

    first, second = f"T{secrets.token_hex(3).upper()}", f"T{secrets.token_hex(3).upper()}"
    page = {"page": 1, "total_pages": 1, "total_projects": 2,
            "projects": [summary(first), summary(second)]}  # fmt: skip
    key = start()
    assert client.post("/dpwh/fetch/page", headers=key, json=page).json()["done"] == 0
    answer = response_for(first).decode()
    client.post("/dpwh/fetch/record", headers=key,
                json={"summary": summary(first), "answer": answer,
                      "page": 1, "page_done": 1, "page_size": 2})  # fmt: skip
    client.post("/dpwh/fetch/stop", headers=key, json={"reason": "Stopped by you."})

    # Resume: the page's progress is carried (once the database has its columns), and the
    # project already checked is not fetched again.
    key = start()
    carried = client.get("/dpwh/fetch", headers=key).json()
    assert carried["checked"] == 1
    if "page" in carried:
        assert (carried["page"], carried["page_done"], carried["page_size"]) == (1, 1, 2)
    resumed = client.post("/dpwh/fetch/page", headers=key, json=page).json()
    assert resumed["fetch"] == [second] and resumed["done"] == 1

    # After a finished fetch, the next one checks every project again.
    client.post("/dpwh/fetch/stop", headers=key, json={"reason": "Done: the list has been read."})
    key = start()
    assert set(client.post("/dpwh/fetch/page", headers=key, json=page).json()["fetch"]) == {
        first,
        second,
    }


def test_what_changed_names_every_difference_the_fingerprint_sees():
    from ghostwatch_api.fetching import what_changed
    from ghostwatch_api.runs import source_record

    original = source_record("24MC0100")
    assert original is not None
    # Nothing but a point nudged a few tens of metres: said so, not "documents or places".
    nudged = original | {"latitude": float(original["latitude"]) + 0.0003}
    said = what_changed(nudged, "changed")
    assert len(said) == 1 and said[0].startswith("location: moved about ")
    assert said[0].endswith(" m")
    # A value moves, and a bidder is added: each named, with was and now or the counts.
    bidders = list(original["bidders"] or [])
    more = bidders + [{"name": "NEW BIDDER", "pcabId": None, "participation": None, "isWinner": 0}]
    now = "On-Going" if original["status"] != "On-Going" else "Completed"
    said = what_changed(original | {"status": now, "bidders": more}, "changed")
    assert any(line.startswith("status: ") and line.endswith(f" → {now}") for line in said)
    assert f"bidders: {len(bidders)} → {len(more)}" in said
    assert not any("none of the compared" in line for line in said)
    # A project the map hasn't got is new.
    assert what_changed(original | {"contractId": "NOSUCH1"}, "changed") == ["New to the map"]
