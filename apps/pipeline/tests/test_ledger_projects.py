"""The projects table (A1 step 2): one row per contract, typed, with raw contractor IDs.

Checked on the real ledger. No real example, so untested (A1 plan, step 11): a value that doesn't
parse (none in the snapshot), and duplicate contract IDs stopping the build."""

import datetime as dt
from decimal import Decimal

import pytest


def row(con, contract_id):
    cursor = con.execute("select * from projects where contract_id = ?", [contract_id])
    return dict(zip([d[0] for d in cursor.description], cursor.fetchone(), strict=True))


def raw_of(con, contract_id, *fields):
    quoted = ", ".join(f'"{f}"' for f in fields)
    return con.execute(f"select {quoted} from raw where contractId = ?", [contract_id]).fetchone()


def test_one_row_per_contract(ledger):
    con, report = ledger
    assert report["projects"]["projects"] == 248_421
    assert con.execute("select count(distinct contract_id) from projects").fetchone() == (248_421,)


@pytest.mark.parametrize(
    ("contract_id", "date"),
    [
        ("22DJ0023", dt.date(2022, 2, 11)),  # 2022-02-11 00:00:00.0000000
        ("25DC0272", dt.date(2025, 12, 23)),  # 2025-12-23T00:00:00
        ("25JC0050", dt.date(2025, 6, 16)),  # 2025-06-16
        ("25FI0072", dt.date(2025, 12, 9)),  # 12/09/2025 12:00:00 AM: month first
    ],
)
def test_every_date_format_the_source_writes_is_read(ledger, contract_id, date):
    con, _ = ledger
    assert row(con, contract_id)["date_of_award"] == date


def test_values_are_typed(ledger):
    con, report = ledger
    project = row(con, "21G00130")
    award, abc, status_1, year, region, province = raw_of(
        con, "21G00130", "awardAmount", "abc", "status_1", "infraYear", "region", "province"
    )
    assert award == "26,000,000.00"
    assert project["award_amount"] == Decimal("26000000.00")  # thousands separators read
    assert project["abc"] == Decimal(abc)
    assert project["procurement_status"] == status_1
    assert project["infra_year"] == int(year)
    assert (project["office_region"], project["office"]) == (region, province)
    assert (project["has_images"], project["total_images"]) == (True, 2)
    assert project["report_count"] is None  # not in the snapshot
    assert (project["snapshot_id"], project["ingested_by"]) == (
        "test",
        "ghostwatch_pipeline.ledger",
    )
    assert report["projects"]["unparsed"] == dict.fromkeys(report["projects"]["unparsed"], 0)


def test_an_empty_document_link_is_no_document(ledger):
    con, _ = ledger
    assert raw_of(con, "22NB0039", "advertisement") == ("",)
    assert row(con, "22NB0039")["advertisement_url"] is None


def test_placeholders_and_zero_budgets_are_missing_and_counted(ledger):
    con, report = ledger
    # 25FI0072: advertised and bid on "01/01/1900 12:00:00 AM", with a budget of 0.
    assert raw_of(con, "25FI0072", "budget") == (0.0,)
    project = row(con, "25FI0072")
    assert project["budget"] is None
    assert project["advertisement_date"] is None
    assert project["bid_submission_deadline"] is None
    counts = report["projects"]
    assert counts["placeholder_dates"]["advertisement_date"] == 446
    assert counts["placeholder_dates"]["bid_submission_deadline"] == 186
    assert counts["budget_zero"] == 7_266


@pytest.mark.parametrize(
    ("contract_id", "ids"),
    [
        ("19HF0069", [("35388", False)]),  # (FORMERLY: ...) (35388)
        ("23GA0203", [("39196", True)]),  # ([REVOKED] 39196)
        ("23FM0030", [("34274", False), ("16126", False)]),  # a joint venture
        ("23A00095", [("31564", False), ("31762", True)]),  # both, one revoked
        ("21Z00007", [("17267", False), ("OECO_16693", False), ("OECO_29591", False)]),
        ("19Z00011", [("OECO_16634", False)]),  # a foreign firm
        ("19Z00012", []),  # a foreign firm with no ID
    ],
)
def test_contractor_ids_are_read_with_their_revoked_marks(ledger, contract_id, ids):
    con, _ = ledger
    project = row(con, contract_id)
    assert [(c["id"], c["revoked"]) for c in project["contractor_ids"]] == ids
    assert project["contractor_raw"] == raw_of(con, contract_id, "contractor")[0]


def test_contractor_counts(ledger):
    _, report = ledger
    assert report["projects"]["joint_ventures"] == 11_612  # 5 of them foreign (OECO_ IDs)
    assert report["projects"]["contractor_without_id"] == 4  # 3 foreign firms, 1 JV of 3


def test_columns_the_spec_excludes_are_absent(ledger):
    con, _ = ledger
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


def test_flood_control_count(ledger):
    con, _ = ledger
    flood = con.execute(
        "select count(*) from projects where category = 'Flood Control and Drainage'"
    ).fetchone()[0]
    assert flood == 33_866  # criterion 3
