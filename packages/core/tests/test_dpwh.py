"""Reading a project saved from DPWH's API (A17), checked on a real response: 24MC0100, saved from
DPWH's site in a browser on 2026-11-09 (data/raw/dpwh-api/, not committed: hard rule 5)."""

import copy
import datetime as dt
import json
from pathlib import Path

import duckdb
import pytest
from ghostwatch_core.dpwh import (
    RAW_COLUMNS,
    NotAProject,
    data_gaps,
    differences,
    fingerprint,
    flatten,
)

RAW = Path(__file__).parents[3] / "data" / "raw"
RESPONSE = RAW / "dpwh-api" / "2026-11-09" / "24MC0100.json"
SNAPSHOT = RAW / "huggingface" / "2026-10-16" / "dpwh_transparency_data_all_details.parquet"


@pytest.fixture(scope="module")
def response():
    if not RESPONSE.exists():
        pytest.skip("DPWH's response for 24MC0100 not saved on this computer")
    return json.loads(RESPONSE.read_text(encoding="utf-8"))


def test_flatten_gives_the_raw_columns(response):
    record = flatten(response)
    assert tuple(record) == RAW_COLUMNS
    assert record["contractId"] == "24MC0100"
    assert record["region"] == "Region XII"  # from location
    assert record["latitude"] == 7.32358977777778  # from location.coordinates
    assert record["status_1"] == "A"  # procurement.status
    assert record["awardAmount"] == "2885000.01"
    assert record["noticeOfAward"].endswith("/24MC0100/24mc0100.pdf")  # from links
    assert record["totalImages"] == 48  # from imageSummary
    assert len(record["components"]) == 12
    assert record["components"][5]["province"] == "CAPIZ"
    assert record["components"][0]["coordinates"]["source"] == "infra_track"


@pytest.mark.parametrize(
    ("response", "reason"),
    [
        ({"hello": 1}, "no data"),
        ({"code": "NOT_FOUND", "data": None}, "NOT_FOUND"),
        ({"code": "SUCCESS", "data": [{"contractId": "24MC0100"}]}, "list page"),
        ({"code": "SUCCESS", "data": {"contractId": "../etc"}}, "no valid contract ID"),
    ],
)
def test_files_that_are_not_a_project_are_refused_with_a_reason(response, reason):
    with pytest.raises(NotAProject, match=reason):
        flatten(response)


def test_a_project_dpwh_changed_since_the_snapshot_shows_what_changed(response):
    if not SNAPSHOT.exists():
        pytest.skip("real snapshot not downloaded")
    cursor = duckdb.connect().execute(
        f"select * from '{SNAPSHOT.as_posix()}' where contractId = '24MC0100'"
    )
    snapshot = dict(zip([d[0] for d in cursor.description], cursor.fetchone(), strict=True))
    record = flatten(response)
    # DPWH has since refined all twelve components' coordinates; nothing else changed.
    assert fingerprint(record) != fingerprint(snapshot)
    assert differences(record, snapshot) == [
        "latitude", "longitude", "components", "latitude_1", "longitude_1", "coordinates",
    ]  # fmt: skip
    assert snapshot["components"][0]["coordinates"]["latitude"] == 7.2546019


def test_the_fingerprint_sees_documents_and_the_record_but_not_photos(response):
    record = flatten(response)
    assert fingerprint(copy.deepcopy(record) | {"totalImages": 52}) == fingerprint(record)
    moved = copy.deepcopy(record) | {
        "noticeOfAward": "https://www.dpwh.gov.ph/notice_of_award/24MC0100.pdf"
    }
    assert differences(moved, record) == ["noticeOfAward"]
    nudged = copy.deepcopy(record) | {"latitude": record["latitude"] + 1e-9}
    assert differences(nudged, record) == ["latitude"]  # any decimal counts
    changed = copy.deepcopy(record) | {"status": "On-Going", "progress": 80.0}
    assert fingerprint(changed) != fingerprint(record)
    assert differences(changed, record) == ["status", "progress"]


def test_gaps_in_dpwhs_data_are_listed_by_field(response):
    record = flatten(response)
    fields = [g["field"] for g in data_gaps(record)]
    # 24MC0100: completed, with nothing paid, no program of work, and nothing marked verified.
    assert {"amountPaid", "programOfWork", "engineeringDesign", "isVerifiedByDpwh"} <= set(fields)
    assert "abc" not in fields and "completionDate" not in fields
    emptied = record | {"completionDate": None, "noticeOfAward": "", "amountPaid": 5}
    fields = [g["field"] for g in data_gaps(emptied)]
    assert "completionDate" in fields and "noticeOfAward" in fields and "amountPaid" not in fields
    # What DPWH normally fills raises a flag; what it never fills is only listed.
    flags = {g["field"]: g["flag"] for g in data_gaps(emptied | {"totalImages": 0})}
    assert flags["noticeOfAward"] == "missing_data" and flags["totalImages"] == "no_photos"
    assert flags["programOfWork"] is None and flags["isVerifiedByDpwh"] is None


def test_numbers_and_dates_are_written_one_way(response):
    record = flatten(response)
    # The snapshot stores dates as dates and whole numbers as floats; the API writes text and ints.
    as_snapshot = record | {
        "budget": float(record["budget"]),
        "startDate": dt.date(2024, 6, 20),
        "progress": 100.0,
    }
    assert fingerprint(as_snapshot) == fingerprint(record)


def test_a_summary_fingerprint_ignores_what_changes_without_the_project():
    from ghostwatch_core.dpwh import summary_fingerprint

    summary = {"contractId": "20HD0038", "status": "Completed", "progress": 100, "budget": 49000000,
               "location": {"province": "Cebu 4th DEO", "region": "Region VII"},
               "isLive": False, "reportCount": 0}  # fmt: skip
    same = summary | {"isLive": True, "reportCount": 3, "livestreamUrl": "x"}
    assert summary_fingerprint(summary) == summary_fingerprint(same)
    assert summary_fingerprint(summary) != summary_fingerprint(summary | {"progress": 90})
