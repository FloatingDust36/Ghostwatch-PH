"""Measuring the document reading and the red flags from staff reviews (spec:
docs/specs/A11-evaluation-from-reviews.md). The counts are over the whole test schema, so each
test compares them before and after its own draft.

The draft is a real run (conftest.py): DPWH's response for 24MC0100, imported under a new
contract ID, with its real notice of award read by the admin screen's OCR and the AI's answer."""

import secrets


def as_(accounts, name: str) -> dict:
    return {"Authorization": f"Bearer {accounts['tokens'][name]}"}


def counts(client, headers) -> dict:
    summary = client.get("/staff/evaluation", headers=headers).json()
    return {
        "documents": summary["documents"],
        "flags": {(f["source"], f["code"]): f for f in summary["flags"]},
        "facts": {f["fact"]: f for f in summary["facts"]},
    }


def test_fact_checks_and_flag_reviews_become_the_evaluations_counts(client, accounts, run_project):
    staff = as_(accounts, "investigator")
    before = counts(client, staff)
    fresh = f"T{secrets.token_hex(3).upper()}"
    run_project(fresh)
    after = counts(client, staff)

    def grew(kind: str, key, field: str, by: int, start: dict = before, end: dict = after):
        old = (
            start[kind].get(key, {}).get(field, 0)
            if kind != "documents"
            else start[kind].get(key, 0)
        )
        new = end[kind].get(key, {}).get(field, 0) if kind != "documents" else end[kind].get(key, 0)
        assert new - old == by, (kind, key, field)

    # The notice of award is read; the other three documents aren't fetched in tests.
    grew("documents", "read", None, 1)
    grew("documents", "unreadable", None, 3)
    for fact in ("contract_amount", "contractor", "province", "municipality", "date_of_award"):
        grew("facts", fact, "read", 1)
    grew("flags", ("ledger", "location_mismatch"), "raised", 6)  # components 6-8, both labels
    # The three not fetched, and the notice naming 24MC0100 (the record was imported as another)
    grew("flags", ("rules", "doc_unreadable"), "raised", 4)

    # Staff check facts and review flags; the keys are the admin screen's.
    url = f"/staff/projects/{fresh}"
    assert client.post(f"{url}/facts", headers=staff,
                       json={"doc_type": "notice_of_award", "fact": "contract_amount",
                             "verdict": "right"}).status_code == 200  # ₱2,885,000.01  # fmt: skip
    # The municipality read (Midsayap) is the contractor's address, not where the work is.
    client.post(f"{url}/facts", headers=staff,
                json={"doc_type": "notice_of_award", "fact": "municipality", "verdict": "wrong"})  # fmt: skip
    client.post(f"{url}/reviews", headers=staff,
                json={"flag_key": "notice_of_award:doc_unreadable:0", "status": "dismissed"})  # fmt: skip
    client.post(f"{url}/reviews", headers=staff,
                json={"flag_key": "location_mismatch:6:components[].province",
                      "status": "escalated"})  # fmt: skip
    checked = counts(client, staff)
    grew("facts", "contract_amount", "right", 1, after, checked)
    grew("facts", "municipality", "wrong", 1, after, checked)
    grew("flags", ("rules", "doc_unreadable"), "not_held", 1, after, checked)
    grew("flags", ("ledger", "location_mismatch"), "held", 1, after, checked)

    opened = client.get(url, headers=staff).json()
    assert opened["fact_checks"] == {
        "notice_of_award:contract_amount": "right",
        "notice_of_award:municipality": "wrong",
    }

    # A check can be changed.
    client.post(f"{url}/facts", headers=staff,
                json={"doc_type": "notice_of_award", "fact": "municipality", "verdict": "right"})  # fmt: skip
    assert (
        client.get(url, headers=staff).json()["fact_checks"]["notice_of_award:municipality"]
        == "right"
    )


def test_the_evaluation_is_for_staff_only(client, accounts):
    assert client.get("/staff/evaluation").status_code == 401
    assert client.get("/staff/evaluation", headers=as_(accounts, "outsider")).status_code == 403
    bad = {"doc_type": "notice_of_award", "fact": "Robert'); --", "verdict": "right"}
    assert client.post("/staff/projects/X/facts", headers=as_(accounts, "investigator"),
                       json=bad).status_code == 422  # fmt: skip
