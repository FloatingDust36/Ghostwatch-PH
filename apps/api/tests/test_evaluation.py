"""Measuring the document reading and the red flags from staff reviews (spec:
docs/specs/A11-evaluation-from-reviews.md). The counts are over the whole test schema, so each
test compares them before and after its own draft.
"""

import copy
import json
import secrets
from pathlib import Path

SAMPLE = json.loads(
    (Path(__file__).parents[3] / "packages/core/tests/dpwh_sample.json").read_text("utf-8")
)


def as_(accounts, name: str) -> dict:
    return {"Authorization": f"Bearer {accounts['tokens'][name]}"}


def counts(client, headers) -> dict:
    summary = client.get("/staff/evaluation", headers=headers).json()
    return {
        "documents": summary["documents"],
        "flags": {(f["source"], f["code"]): f for f in summary["flags"]},
        "facts": {f["fact"]: f for f in summary["facts"]},
    }


def draft(client, accounts, db) -> str:
    """A project with a finished run: two facts read, one AI flag, one ledger flag."""
    admin = as_(accounts, "administrator")
    fresh = f"T{secrets.token_hex(3).upper()}"
    data = copy.deepcopy(SAMPLE)
    data["data"]["contractId"] = fresh
    files = [("file", ("x.json", json.dumps(data).encode(), "application/json"))]
    client.post("/staff/projects/import", headers=admin, files=files)
    client.post("/staff/projects/run", headers=admin, json={"contract_ids": [fresh]})
    run_id = client.get(f"/staff/projects/{fresh}", headers=admin).json()["run"]["id"]
    flag = {
        "code": "budget_zero",
        "component": None,
        "field": "budget",
        "value": "0",
        "found": None,
    }
    entry = {
        "format": 1,
        "record": {"contract_id": fresh, "red_flags": [flag]},
        "row": {},
        "sites": [],
    }
    noa = {
        "doc_type": "notice_of_award",
        "url": "https://dcs.infrawatch.ph/x.pdf",
        "status": "read",
        "facts": {
            "contract_amount": {"value": 1.0, "quote": "P 1.00"},
            "province": {"value": "Cotabato", "quote": "Cotabato"},
        },
        "red_flags": [
            {"code": "doc_scope_mismatch", "field": "description", "value": "x",
             "found": "A school, not a road.", "quote": "school", "by": "ai"},
        ],
    }  # fmt: skip
    blocked = {"doc_type": "advertisement", "url": "https://www.dpwh.gov.ph/x.pdf",
               "status": "not_fetched"}  # fmt: skip
    db.rpc(
        "finish_run",
        {"p_run_id": run_id, "p_draft": {"entry": entry, "documents": [noa, blocked]},
         "p_error": None},
    )  # fmt: skip
    return fresh


def test_fact_checks_and_flag_reviews_become_the_evaluations_counts(client, accounts, db):
    staff = as_(accounts, "investigator")
    before = counts(client, staff)
    fresh = draft(client, accounts, db)
    after = counts(client, staff)

    def grew(kind: str, key, field: str, by: int, start: dict = before, end: dict = after):
        old = (
            start[kind].get(key, {}).get(field, 0)
            if kind != "documents"
            else start[kind].get(key, 0)
        )
        new = end[kind].get(key, {}).get(field, 0) if kind != "documents" else end[kind].get(key, 0)
        assert new - old == by, (kind, key, field)

    grew("documents", "read", None, 1)
    grew("documents", "not_fetched", None, 1)
    grew("facts", "contract_amount", "read", 1)
    grew("flags", ("ai", "doc_scope_mismatch"), "raised", 1)
    grew("flags", ("ledger", "budget_zero"), "raised", 1)

    # Staff mark a fact and review the flags; the keys are the admin screen's.
    url = f"/staff/projects/{fresh}"
    assert client.post(f"{url}/facts", headers=staff,
                       json={"doc_type": "notice_of_award", "fact": "contract_amount",
                             "verdict": "right"}).status_code == 200  # fmt: skip
    client.post(f"{url}/facts", headers=staff,
                json={"doc_type": "notice_of_award", "fact": "province", "verdict": "wrong"})  # fmt: skip
    client.post(f"{url}/reviews", headers=staff,
                json={"flag_key": "notice_of_award:doc_scope_mismatch:0", "status": "dismissed"})  # fmt: skip
    client.post(f"{url}/reviews", headers=staff,
                json={"flag_key": "budget_zero::budget", "status": "escalated"})  # fmt: skip
    checked = counts(client, staff)
    grew("facts", "contract_amount", "right", 1, after, checked)
    grew("facts", "province", "wrong", 1, after, checked)
    grew("flags", ("ai", "doc_scope_mismatch"), "not_held", 1, after, checked)
    grew("flags", ("ledger", "budget_zero"), "held", 1, after, checked)

    opened = client.get(url, headers=staff).json()
    assert opened["fact_checks"] == {
        "notice_of_award:contract_amount": "right",
        "notice_of_award:province": "wrong",
    }

    # A check can be changed.
    client.post(f"{url}/facts", headers=staff,
                json={"doc_type": "notice_of_award", "fact": "province", "verdict": "right"})  # fmt: skip
    assert (
        client.get(url, headers=staff).json()["fact_checks"]["notice_of_award:province"] == "right"
    )


def test_the_evaluation_is_for_staff_only(client, accounts):
    assert client.get("/staff/evaluation").status_code == 401
    assert client.get("/staff/evaluation", headers=as_(accounts, "outsider")).status_code == 403
    bad = {"doc_type": "notice_of_award", "fact": "Robert'); --", "verdict": "right"}
    assert client.post("/staff/projects/X/facts", headers=as_(accounts, "investigator"),
                       json=bad).status_code == 422  # fmt: skip
