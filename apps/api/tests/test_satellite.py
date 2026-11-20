"""The satellite check's choices (ADR 0051): which site, which times, and what is kept."""

import datetime as dt

import pytest
from ghostwatch_api.satellite import NoPictures, Picture, check, site_of, windows

TODAY = dt.date(2026, 11, 21)
RECORD = {
    "description": "CONSTRUCTION OF ROAD",
    "category": "Roads",
    "status": "Completed",
    "start_date": "2022-03-01",
    "completion_date": "2022-12-15",
    "sites": [
        {"longitude": 125.0, "latitude": 7.0, "water_m": 2500},  # out at sea: not looked at
        {"longitude": 124.99802, "latitude": 7.2546, "water_m": None},
    ],
}


def test_the_site_is_the_first_on_land():
    assert site_of(RECORD) == (124.99802, 7.2546)
    assert site_of({"sites": []}) is None


def test_before_is_the_year_before_the_start_and_after_the_year_after_completion():
    before, after = windows(RECORD, TODAY)
    assert before == (dt.date(2021, 3, 1), dt.date(2022, 2, 28))
    assert after == (dt.date(2022, 12, 15), dt.date(2023, 12, 15))
    ongoing = windows({**RECORD, "completion_date": None}, TODAY)[1]
    assert ongoing == (dt.date(2026, 5, 25), TODAY)  # the last half year
    with pytest.raises(NoPictures):
        windows({**RECORD, "start_date": None}, TODAY)


class Sky:
    def clearest(self, lng, lat, start, end):
        return Picture(item="S2", date=end.isoformat(), cloud=2.0, url="u")

    def png(self, picture):
        return b"png"


class Eyes:
    def __init__(self, answer):
        self.answer = answer

    def look(self, system, text, pictures):
        assert len(pictures) == 2 and "before work started on 2022-03-01" in text
        return self.answer, "openrouter/test"


def test_what_the_model_sees_is_kept_only_if_it_is_usable():
    seen = check(Sky(), Eyes({"change": "visible", "what": "A road now crosses the center."}),
                 RECORD, TODAY)  # fmt: skip
    assert seen["key"] == "sat:1" and seen["change"] == "visible"
    assert seen["credit"].startswith("Contains modified Copernicus Sentinel data")
    accusing = Eyes({"change": "not_visible", "what": "This is a ghost project."})
    assert check(Sky(), accusing, RECORD, TODAY)["change"] == "unclear"
    odd = Eyes({"change": "maybe", "what": "Hard to say."})
    assert check(Sky(), odd, RECORD, TODAY)["what"] == "The model's answer couldn't be used."
