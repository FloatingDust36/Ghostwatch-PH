"""The record's red flags (A1 step 6), checked on the real ledger."""

import pytest

# The flags about price, competition, and empty fields, left aside by the tests of the record's
# places and dates.
OTHERS = {"award_above_ceiling", "near_ceiling", "few_bidders", "missing_data", "no_photos"}


def flags_of(con, contract_id, others=False):
    (flags,) = con.execute(
        "select red_flags from projects where contract_id = ?", [contract_id]
    ).fetchone()
    return [
        (f["component"], f["code"], f["field"], f["value"], f["found"])
        for f in flags
        if (f["code"] in OTHERS) == others
    ]


PROVINCE, REGION = "components[].province", "components[].region"


def test_labels_that_disagree_with_the_coordinates(ledger):
    con, _ = ledger
    # Criterion 13: 24MC0100's components 6 to 8 say CAPIZ, Region VI; they are in Cotabato.
    assert flags_of(con, "24MC0100") == [
        (k, "location_mismatch", field, value, found)
        for k in (6, 7, 8)
        for field, value, found in (
            (PROVINCE, "CAPIZ", "Cotabato"),
            (REGION, "Region VI", "Region XII (SOCCSKSARGEN)"),
        )
    ]
    # Criterion 14: only the region can disagree.
    assert flags_of(con, "24J00184") == [
        (1, "location_mismatch", REGION, "Bangsamoro Autonomous Region in Muslim Mindanao",
         "Region IX (Zamboanga Peninsula)"),
    ]  # fmt: skip
    assert any(f[2:] == (PROVINCE, "SORSOGON", "Northern Samar") for f in flags_of(con, "15FL0081"))


@pytest.mark.parametrize(
    "contract_id",
    [
        "24O00011",  # METROPOLITAN MANILA, National Capital Region: the capital region
        "24L00020",  # DAVAO DEL SUR, in Davao City (a city in no province that lies in it)
        "19MA0063",  # MAGUINDANAO, in Maguindanao del Sur (a province since divided)
        "14K00302",  # a record with nothing unusual
    ],
)
def test_labels_that_agree_raise_nothing(ledger, contract_id):
    con, _ = ledger
    assert flags_of(con, contract_id) == []


def test_a_city_in_no_province_is_named_by_the_province_it_lies_in(ledger):
    con, _ = ledger
    # 15L00118 is in Davao City, labelled DAVAO DE ORO.
    assert flags_of(con, "15L00118")[0] == (
        1, "location_mismatch", PROVINCE, "DAVAO DE ORO", "Davao del Sur"
    )  # fmt: skip


def test_labels_are_checked_in_the_water_near_a_barangay(ledger):
    con, _ = ledger
    # 22OF0123 is in the water off Quezon, labelled METROPOLITAN MANILA.
    assert con.execute(
        "select placed_by from components where contract_id = '22OF0123' and position = 1"
    ).fetchone() == ("municipal_waters",)
    assert [f[2:4] for f in flags_of(con, "22OF0123")] == [
        (PROVINCE, "METROPOLITAN MANILA"),
        (REGION, "National Capital Region"),
    ]


def test_far_offshore_is_flagged_and_its_labels_not_judged(ledger):
    con, _ = ledger
    assert flags_of(con, "22FC0015") == [
        (1, "far_offshore", "components[].coordinates", "14.4281817, 117.480405",
         "280092 m from the nearest barangay"),
    ]  # fmt: skip


def test_missing_coordinates_and_labels(ledger):
    con, _ = ledger
    assert flags_of(con, "15AD0157") == [
        (1, "no_coordinates", "components[].coordinates", None, None)
    ]
    assert flags_of(con, "15BD0114")[:3] == [
        (17, "no_coordinates", "components[].coordinates", None, None),
        (17, "province_empty", PROVINCE, None, None),
        (17, "region_empty", REGION, None, None),
    ]


def test_the_whole_projects_red_flags(ledger):
    con, _ = ledger
    assert flags_of(con, "25FI0072") == [
        (None, "budget_zero", "budget", "0", "not recorded"),
        (None, "no_components", "components[]", None, None),
        (None, "placeholder_date", "advertisementDate", "01/01/1900 12:00:00 AM",
         "a stand-in date, not a real one"),
        (None, "placeholder_date", "bidSubmissionDeadline", "01/01/1900 12:00:00 AM",
         "a stand-in date, not a real one"),
    ]  # fmt: skip
    assert flags_of(con, "23MD0026")[0] == (
        None, "awarded_before_advertised", "dateOfAward", "2023-02-02",
        "advertisementDate 2023-09-25",
    )  # fmt: skip
    assert flags_of(con, "15GI0061")[0] == (
        None, "completed_before_start", "completionDate", "2016-06-19", "startDate 2018-02-10"
    )  # fmt: skip


def test_price_and_competition(ledger):
    con, _ = ledger
    # 24MC0100: one bidder, at 99.65% of the approved budget.
    assert flags_of(con, "24MC0100", others=True) == [
        (None, "few_bidders", "bidders[]", "1", None),
        (None, "near_ceiling", "awardAmount", "2885000.01", "abc 2895000.00"),
    ]
    # 18Z00004: foreign-assisted, awarded above the ceiling (not also "near" it).
    codes = [f[1] for f in flags_of(con, "18Z00004", others=True)]
    assert "award_above_ceiling" in codes and "near_ceiling" not in codes


def test_counts(ledger):
    _, report = ledger
    # Spec criterion 16
    assert report["red_flags"] == {
        "no_components": 6_791,
        "no_coordinates": 32_519,
        "far_offshore": 64,
        "province_empty": 17,
        "region_empty": 17,
        "location_mismatch": 5_909,
        "location_mismatch_by_field": {PROVINCE: 3_559, REGION: 2_350},
        "placeholder_date": 632,
        "budget_zero": 7_266,
        "completed_before_start": 6,
        "awarded_before_advertised": 1,
        "award_above_ceiling": 15,
        "near_ceiling": 47_709,
        "few_bidders": 46_848,
        "missing_data": 163_792,
        "no_photos": 6_913,
        "projects_with_red_flags": 151_621,
    }
