import copy
import json
from pathlib import Path

import pytest
from ghostwatch_core.dpwh import RAW_COLUMNS, NotAProject, differences, fingerprint, flatten

# A made-up project in the exact shape DPWH's API returns (no real record is committed, hard
# rule 5).
SAMPLE = json.loads((Path(__file__).parent / "dpwh_sample.json").read_text(encoding="utf-8"))


def test_flatten_gives_the_raw_columns():
    record = flatten(SAMPLE)
    assert tuple(record) == RAW_COLUMNS
    assert record["contractId"] == "TEST0026"
    assert record["region"] == "Region XII"  # from location
    assert record["latitude"] == 7.237954  # from location.coordinates
    assert record["status_1"] == "F"  # procurement.status
    assert record["awardAmount"] == "12345678.9"
    assert record["noticeOfAward"].endswith("TEST0026NOA.pdf")  # from links
    assert record["totalImages"] == 9  # from imageSummary
    assert record["components"][0]["coordinates"]["source"] == "infra_track"


@pytest.mark.parametrize(
    ("response", "reason"),
    [
        ({"hello": 1}, "no data"),
        ({"code": "NOT_FOUND", "data": None}, "NOT_FOUND"),
        ({"code": "SUCCESS", "data": [{"contractId": "X"}]}, "list page"),
        ({"code": "SUCCESS", "data": {"contractId": "../etc"}}, "no valid contract ID"),
    ],
)
def test_other_files_are_refused_with_a_reason(response, reason):
    with pytest.raises(NotAProject, match=reason):
        flatten(response)


def test_the_fingerprint_ignores_links_and_photos_but_not_the_record():
    record = flatten(SAMPLE)
    moved = copy.deepcopy(record) | {
        "noticeOfAward": "https://dcs.infrawatch.ph/notice_of_award/TEST0026/TEST0026NOA.pdf",
        "totalImages": 12,
    }
    assert fingerprint(moved) == fingerprint(record)
    changed = copy.deepcopy(record) | {"status": "On-Going", "progress": 80.0}
    assert fingerprint(changed) != fingerprint(record)
    assert differences(changed, record) == ["status", "progress"]


def test_numbers_and_dates_are_written_one_way():
    import datetime as dt

    record = flatten(SAMPLE)
    as_snapshot = record | {
        "budget": 12345678.90,
        "startDate": dt.date(2021, 2, 26),
        "progress": 100,
    }
    assert fingerprint(as_snapshot) == fingerprint(record)
