"""The projects table (A1 step 2): one row per contract, typed, with raw contractor IDs."""

import datetime as dt
from decimal import Decimal

import pytest
from ghostwatch_pipeline.ledger.projects import DuplicateContracts, build_projects
from ghostwatch_pipeline.ledger.raw import connect, open_raw
from ghostwatch_pipeline.paths import HF_SNAPSHOT


def build(tmp_path, write_raw, records):
    con = connect(open_raw(write_raw(tmp_path, records)), "v1")
    counts = build_projects(con)
    return con, counts


def row(con, contract_id):
    cursor = con.execute("select * from projects where contract_id = ?", [contract_id])
    return dict(zip([d[0] for d in cursor.description], cursor.fetchone(), strict=True))


def test_one_row_per_contract_with_typed_values(tmp_path, raw_record, write_raw):
    record = raw_record(
        contractId="21NA0052",
        status="Completed",
        status_1="F",
        infraYear="2021",
        budget=12_000_000.0,
        abc="11940000.00",
        awardAmount="11,836,016.46",
        advertisementDate="2021-04-15 00:00:00.0000000",
        bidSubmissionDeadline="2021-05-11",
        dateOfAward="2021-06-14T00:00:00",
        startDate=dt.date(2021, 7, 1),
        region="Region XIII",
        province="Agusan del Norte DEO",
        contractor="LEGACY CONSTRUCTION (31564)",
        contractAgreement="https://dcs.infrawatch.ph/contract_agreement/21NA0052/x.pdf",
        programOfWork="",
        advertisement="",
        hasImages=True,
        totalImages=11,
    )
    con, counts = build(tmp_path, write_raw, [record])
    project = row(con, "21NA0052")
    assert project["procurement_status"] == "F"
    assert project["infra_year"] == 2021
    assert project["abc"] == Decimal("11940000.00")
    assert project["award_amount"] == Decimal("11836016.46")  # thousands separators read
    assert project["advertisement_date"] == dt.date(2021, 4, 15)
    assert project["bid_submission_deadline"] == dt.date(2021, 5, 11)
    assert project["date_of_award"] == dt.date(2021, 6, 14)
    assert project["start_date"] == dt.date(2021, 7, 1)
    assert (project["office_region"], project["office"]) == ("Region XIII", "Agusan del Norte DEO")
    assert project["advertisement_url"] is None  # empty string: no document
    assert (project["has_images"], project["total_images"]) == (True, 11)
    assert project["report_count"] is None  # not in the snapshot
    assert (project["snapshot_id"], project["ingested_by"]) == ("v1", "ghostwatch_pipeline.ledger")
    assert counts["unparsed"] == {
        "advertisement_date": 0,
        "bid_submission_deadline": 0,
        "date_of_award": 0,
        "abc": 0,
        "award_amount": 0,
    }


def test_placeholders_and_zero_budgets_are_missing_and_counted(tmp_path, raw_record, write_raw):
    record = raw_record(
        contractId="A",
        status="For Procurement",
        budget=0.0,
        advertisementDate="01/01/1900 12:00:00 AM",
        bidSubmissionDeadline="1900-01-01 00:00:00.0000000",
        dateOfAward="12/09/2025 12:00:00 AM",
    )
    con, counts = build(tmp_path, write_raw, [record])
    project = row(con, "A")
    assert project["budget"] is None
    assert project["advertisement_date"] is None
    assert project["bid_submission_deadline"] is None
    assert project["date_of_award"] == dt.date(2025, 12, 9)  # month first, as the source writes it
    assert counts["placeholder_dates"]["advertisement_date"] == 1
    assert counts["placeholder_dates"]["bid_submission_deadline"] == 1
    assert counts["budget_zero"] == 1


def test_a_value_that_does_not_parse_is_counted(tmp_path, raw_record, write_raw):
    _, counts = build(tmp_path, write_raw, [raw_record(abc="about 5 million", dateOfAward="soon")])
    assert counts["unparsed"]["abc"] == 1
    assert counts["unparsed"]["date_of_award"] == 1


@pytest.mark.parametrize(
    ("contractor", "ids"),
    [
        ("JAMARI CONSTRUCTION (FORMERLY FRAE CONSTRUCTION) (21580)", [("21580", False)]),
        ("ST. TIMOTHY CONSTRUCTION CORPORATION ([REVOKED] 39196)", [("39196", True)]),
        (
            "JEMAK CONSTRUCTION & SUPPLY (32056) / RAM BUILDERS (10549)",
            [("32056", False), ("10549", False)],
        ),
        (
            (
                "BADOC BUILDERS & SUPPLY, INC. (FORMERLY: BADOC BUILDER & SUPPLY (31564) / "
                "ST. GERRARD CONSTRUCTION (FORMERLY:ST. GERRARD CONSTRUCTION) ([REVOKED] 31762)"
            ),
            [("31564", False), ("31762", True)],
        ),
        ("CHINA WUYI CO., LTD (OECO_16634)", [("OECO_16634", False)]),
        ("CHINA WUYI CO., LTD", []),
    ],
)
def test_contractor_ids_are_read_with_their_revoked_marks(
    tmp_path, raw_record, write_raw, contractor, ids
):
    con, _ = build(tmp_path, write_raw, [raw_record(contractor=contractor)])
    project = row(con, "TEST0001")
    assert [(c["id"], c["revoked"]) for c in project["contractor_ids"]] == ids
    assert project["contractor_raw"] == contractor


def test_columns_the_spec_excludes_are_absent(tmp_path, raw_record, write_raw):
    con, _ = build(tmp_path, write_raw, [raw_record(amountPaid=0, verified=False)])
    columns = {d[0] for d in con.execute("select * from projects limit 0").description}
    assert not columns & {
        "amountPaid",
        "amount_paid",
        "verified",
        "isVerifiedByDpwh",
        "isVerifiedByPublic",
        "livestreamUrl",
        "livestream_url",
    }


def test_duplicate_contract_ids_stop_the_build(tmp_path, raw_record, write_raw):
    with pytest.raises(DuplicateContracts, match=r"X \(2×\)"):
        build(tmp_path, write_raw, [raw_record(contractId="X"), raw_record(contractId="X")])


@pytest.mark.skipif(not HF_SNAPSHOT.exists(), reason="real snapshot not downloaded")
def test_the_real_snapshot():
    con = connect(open_raw(HF_SNAPSHOT), "check")
    counts = build_projects(con)
    assert counts["projects"] == 248_421  # criterion 2: every distinct contract
    flood = con.execute(
        "select count(*) from projects where category = 'Flood Control and Drainage'"
    ).fetchone()[0]
    assert flood == 33_866  # criterion 3
    assert counts["unparsed"] == dict.fromkeys(counts["unparsed"], 0)
    assert counts["placeholder_dates"]["advertisement_date"] == 446
    assert counts["placeholder_dates"]["bid_submission_deadline"] == 186
    assert counts["budget_zero"] == 7_266
    assert counts["joint_ventures"] == 11_612  # 5 of them foreign (OECO_ IDs)
    assert counts["contractor_without_id"] == 4  # 3 foreign firms, 1 joint venture of 3
