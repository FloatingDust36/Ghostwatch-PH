"""Runs driven by an administrator's page, step by step (A17 step 4, ADR 0031): the record's checks
on the server, a scan's pages handed to the page and its OCR text taken back, the draft card.

On real data: DPWH's response for 24MC0100 as an administrator saved it, its notice of award (a
scan), the text the admin screen's OCR read from it, and the AI's answer for that text, replayed
(conftest.py). The map's data must be published (data/public)."""

import json
from pathlib import Path

import pytest
from ghostwatch_api.changes import source_record, what_changed
from ghostwatch_api.projects import data_source
from ghostwatch_core.dpwh import fingerprint


def have_map_data() -> bool:
    try:
        return Path(data_source()).exists() or data_source().startswith("http")
    except FileNotFoundError:
        return False


pytestmark = pytest.mark.skipif(not have_map_data(), reason="needs the map's published data")


def as_(accounts, name: str) -> dict:
    return {"Authorization": f"Bearer {accounts['tokens'][name]}"}


def test_an_imported_project_and_its_scan_are_read_and_the_run_drafts_the_card(
    client, accounts, run_project
):
    steps = run_project("24MC0100")
    assert [(s["step"], s.get("doc_type")) for s in steps] == [
        ("record", None),
        ("review", None),  # the AI reads the whole record (ADR 0051)
        ("photos", None),  # and reviews DPWH's photos of it
        ("document", "contract_agreement"),
        ("document", "notice_of_award"),
        ("read_pages", "notice_of_award"),  # a scan: the page reads it
        ("document", "notice_to_proceed"),
        ("document", "advertisement"),
        ("finish", None),
    ]

    opened = client.get("/staff/projects/24MC0100", headers=as_(accounts, "administrator")).json()
    assert opened["state"] == "draft"
    summaries = {s["name"]: s["summary"] for s in opened["run"]["steps"]}
    assert summaries["Build the record"] == "1 bidder, 12 components"
    assert summaries["Place the sites"] == "12 components: 12 in a barangay"
    assert summaries["Check the record"] == (
        "8 red flags: few_bidders, location_mismatch, near_ceiling"  # one bidder, at 99.65%
    )
    assert summaries["AI review of the record"].startswith("1 thing to look at")
    assert "2 findings dropped" in summaries["AI review of the record"]
    assert summaries["Photo review"].startswith("1 thing to look at in 4 photos")
    assert "1 finding dropped" in summaries["Photo review"]
    assert summaries["Prepare the card"].startswith("Draft ready")

    documents = {d["doc_type"]: d for d in opened["draft"]["documents"]}
    noa = documents["notice_of_award"]
    assert noa["status"] == "read" and noa["text_source"] == "ocr"
    assert noa["read_from"] == "the PDF an administrator uploaded"
    # The document is reviewed from its pages: each finding names its page; a quote the page
    # doesn't have is left out, and a finding on a page the model wasn't shown is dropped.
    assert noa["pages"] >= 1
    assert [(f["key"], f["page"], f["quote"]) for f in noa["red_flags"]] == [
        ("notice_of_award:1", 1, None)
    ]
    assert noa["red_flags"][0]["fields"] == [{"path": "status", "value": "Completed"}]
    shown = client.get(
        "/staff/projects/24MC0100/documents/notice_of_award/pages/0",
        headers=as_(accounts, "administrator"),
    )
    assert shown.status_code == 200 and shown.headers["content-type"] == "image/jpeg"
    assert documents["contract_agreement"]["status"] == "unreadable"  # not fetched in tests

    entry = opened["draft"]["entry"]
    assert entry["record"]["contract_id"] == "24MC0100"
    assert entry["row"]["red_flags"] == ["few_bidders", "location_mismatch", "near_ceiling"]
    # What DPWH leaves empty is listed beside them, by field.
    assert "amountPaid" in [g["field"] for g in entry["record"]["data_gaps"]]
    # DPWH has since corrected the coordinates: each site is now in the municipality its
    # description names (the snapshot had the first one in Matalam, not Arakan).
    arakan, roxas, magpet, antipas = "1204718000", "1204713000", "1204706000", "1204715000"
    assert [s["municipality"] for s in entry["sites"]] == (
        [arakan] * 5 + [roxas] * 3 + [magpet] * 3 + [antipas]
    )


def test_a_changed_project_is_checked_whole_again_and_says_what_changed(
    client, accounts, db, drive, offline, forget
):
    # 15FL0081: its components labelled SORSOGON are in Northern Samar. DPWH's record for it, with
    # only the status moved on since the map's data.
    admin = as_(accounts, "administrator")
    original = source_record("15FL0081")
    now = "On-Going" if original["status"] != "On-Going" else "Completed"
    record = original | {"status": now}
    forget("15FL0081")
    db.rpc(
        "load_known_projects",
        {"p_rows": [{"contract_id": "15FL0081", "fingerprint": "x"}], "p_snapshot_id": "test"},
    )
    db.rpc(
        "import_project",
        {
            "p_actor": accounts["ids"]["administrator"],
            "p_contract_id": "15FL0081",
            "p_storage_path": "test/15FL0081-as-fetched.json",
            "p_sha256": "0" * 64,
            "p_record": json.loads(json.dumps(record, default=str)),
            "p_fingerprint": fingerprint(record),
            "p_changes": what_changed(record, "changed"),
        },
    )
    assert client.post(
        "/staff/projects/run", headers=admin, json={"contract_ids": ["15FL0081"]}
    ).json() == {"queued": 1}
    taken = client.post("/staff/runs/take", headers=admin).json()["run"]
    while taken and taken["contract_id"] != "15FL0081":
        drive(admin, taken["run_id"], lambda k: "")
        taken = client.post("/staff/runs/take", headers=admin).json()["run"]
    drive(admin, taken["run_id"], lambda k: "")

    opened = client.get("/staff/projects/15FL0081", headers=admin).json()
    steps = opened["run"]["steps"]
    assert (
        steps[0]["summary"] == f"Changed since the map's data: status: {original['status']} → {now}"
    )
    assert steps[0]["detail"]["changes"] == [f"status: {original['status']} → {now}"]
    assert [s["name"] for s in steps[:4]] == [
        "Read the record", "Build the record", "Place the sites", "Check the record",
    ]  # fmt: skip
    assert "location_mismatch" in opened["draft"]["entry"]["row"]["red_flags"]


def test_only_administrators_drive_runs(client, accounts):
    staff = as_(accounts, "reviewer")
    assert client.post("/staff/runs/take", headers=staff).status_code == 403
    assert client.get("/staff/runs/1/next", headers=staff).status_code == 403
