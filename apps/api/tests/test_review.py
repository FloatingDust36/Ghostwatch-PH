"""The AI review's checks on what a model says (ADR 0051): paths into the record, and values."""

from ghostwatch_api.review import FIELD_MEANINGS, for_review, grounded, meanings, value_at
from ghostwatch_core.dpwh import RAW_COLUMNS

RECORD = {
    "status": "Completed",
    "amountPaid": 0,
    "budget": 49000000,
    "components": [{"province": "CAPIZ"}, {"province": "COTABATO"}],
    "isLive": False,
}


def test_a_path_reads_into_lists_and_objects():
    assert value_at(RECORD, "components[1].province") == "COTABATO"
    for missing in ("permit", "components[5].province", "status.x", "components[0]x"):
        try:
            value_at(RECORD, missing)
        except KeyError:
            continue
        raise AssertionError(missing)


def test_a_finding_stands_only_on_fields_the_record_has_with_those_values():
    def finding(*fields):
        return {"fields": [{"path": p, "value": v} for p, v in fields]}

    assert grounded(finding(("budget", "49,000,000"), ("status", "completed")), RECORD)
    assert grounded(finding(("amountPaid", "0")), RECORD)
    assert not grounded(finding(("budget", "50000000")), RECORD)  # not the record's value
    assert not grounded(finding(("permit", "none")), RECORD)  # no such field
    assert not grounded(finding(("components", "CAPIZ")), RECORD)  # a list, not a value
    assert not grounded({"fields": []}, RECORD)  # must rest on something


def test_the_model_sees_no_bookkeeping():
    assert "isLive" not in for_review(RECORD) and for_review(RECORD)["budget"] == 49000000


def test_the_model_is_told_what_every_field_of_a_dpwh_record_means():
    shown = for_review(dict.fromkeys(RAW_COLUMNS))
    unexplained = [column for column in shown if column not in FIELD_MEANINGS]
    assert unexplained == []
    told = meanings(shown)
    assert "- abc: Approved Budget for the Contract" in told
    assert "never the province where the work is" in told
    assert "- bidders[].participation:" in told and "- totalImages:" not in told
