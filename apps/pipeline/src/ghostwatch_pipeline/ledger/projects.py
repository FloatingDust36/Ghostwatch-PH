"""The projects table: one row per contract (A1 step 2). Where each project is built joins it in
step 7; the spec lists every column (docs/specs/A1-project-ledger.md).

The raw snapshot writes money and most dates as text, in several formats; they are parsed here, and
anything that looks like a value but doesn't parse is counted, never silently dropped.
"""

import duckdb


class DuplicateContracts(Exception):
    """The source has the same contract ID more than once. A person must look; no rule picks."""


# A contractor ID as written in the raw `contractor` text: "(21580)", a revoked licence
# "([REVOKED] 38958)", or a foreign contractor's "(OECO_16634)". A joint venture has several.
CONTRACTOR_ID = r"\((\[REVOKED\] )?((?:OECO_)?\d+)\)"

# Dates the source fills in when there is none.
PLACEHOLDER_DATE = "1900-01-01"


def text_date(column: str) -> str:
    """SQL for a date written as text in any of the snapshot's forms: "2021-04-15 00:00:00.0000000",
    "2025-12-02", "2025-12-17T00:00:00", or "01/01/1900 12:00:00 AM"; the 1900 placeholder is no
    date."""
    parsed = (
        f"coalesce(try_strptime(left({column}, 10), '%Y-%m-%d'), "
        f"try_strptime(split_part({column}, ' ', 1), '%m/%d/%Y'))::date"
    )
    return f"nullif({parsed}, DATE '{PLACEHOLDER_DATE}')"


def text_money(column: str) -> str:
    """SQL for an amount written as text, with or without thousands separators."""
    return f"try_cast(replace({column}, ',', '') as decimal(18, 2))"


def blank(column: str) -> str:
    """SQL for a text column with empty strings as no value."""
    return f"nullif(trim({column}), '')"


def check_unique(con: duckdb.DuckDBPyConnection) -> None:
    duplicates = con.execute(
        "select contractId, count(*) from raw group by contractId having count(*) > 1 "
        "or contractId is null order by contractId"
    ).fetchall()
    if duplicates:
        listed = ", ".join(f"{cid} ({n}×)" for cid, n in duplicates[:20])
        more = f" and {len(duplicates) - 20} more" if len(duplicates) > 20 else ""
        raise DuplicateContracts(
            f"{len(duplicates)} contract IDs appear more than once or are missing: {listed}{more}"
        )


def build_projects(con: duckdb.DuckDBPyConnection) -> dict:
    """Create the `projects` table from the `raw` and `provenance` views (raw.connect). Returns the
    counts the build report records."""
    check_unique(con)
    con.execute(
        f"""
        create table projects as
        select
            -- Identity
            contractId as contract_id,
            {blank("description")} as description,
            {blank("category")} as category,
            {blank("status")} as status,
            -- DPWH's procurement status code (F, A, CP, T, ANV, FNV, TNV, C), as written. Its
            -- meaning isn't documented anywhere public; nothing reads it until DPWH confirms it.
            {blank("status_1")} as procurement_status,
            try_cast(infraYear as integer) as infra_year,
            {blank("programName")} as program_name,
            {blank("sourceOfFunds")} as source_of_funds,
            -- Money (a budget of 0 is "not recorded": every one is For Procurement or Terminated)
            nullif(budget, 0)::decimal(18, 2) as budget,
            {text_money("abc")} as abc,
            {text_money("awardAmount")} as award_amount,
            -- Dates
            {text_date("advertisementDate")} as advertisement_date,
            {text_date("bidSubmissionDeadline")} as bid_submission_deadline,
            {text_date("dateOfAward")} as date_of_award,
            contractEffectivityDate as contract_effectivity_date,
            startDate as start_date,
            completionDate as completion_date,
            expiryDate as expiry_date,
            -- Progress, as recorded (a handful are negative; kept, for A3 to judge)
            progress,
            -- Contractor, raw: the text, and every ID in it with its revoked mark (A2 resolves
            -- who they are)
            {blank("contractor")} as contractor_raw,
            list_transform(
                regexp_extract_all(contractor, '{CONTRACTOR_ID}', 0),
                m -> {{'id': regexp_extract(m, '{CONTRACTOR_ID}', 2),
                       'revoked': contains(m, '[REVOKED]')}}
            ) as contractor_ids,
            -- Handling office: who handles the project, never where it is built (ADR 0015)
            {blank("region")} as office_region,
            {blank("province")} as office,
            -- Documents
            {blank("contractAgreement")} as contract_agreement_url,
            {blank("noticeOfAward")} as notice_of_award_url,
            {blank("noticeToProceed")} as notice_to_proceed_url,
            {blank("advertisement")} as advertisement_url,
            -- Carried from the record
            coalesce(hasImages, false) as has_images,
            coalesce(totalImages, 0) as total_images,
            -- Citizen reports DPWH holds: only its live API returns the count, not the snapshot
            null::integer as report_count,
            provenance.*
        from raw, provenance
        order by contract_id
        """
    )
    return _counts(con)


def _counts(con: duckdb.DuckDBPyConnection) -> dict:
    """What the build did to the values: placeholders and zeros read as missing, and anything that
    should have parsed but didn't (expected 0)."""

    def count(sql: str) -> int:
        return con.execute(sql).fetchone()[0]

    placeholder = {}
    unparsed = {}
    for raw_column, column in (
        ("advertisementDate", "advertisement_date"),
        ("bidSubmissionDeadline", "bid_submission_deadline"),
        ("dateOfAward", "date_of_award"),
    ):
        placeholder[column] = count(f"select count(*) from raw where {raw_column} like '%1900%'")
        unparsed[column] = count(
            f"select count(*) from raw join projects on contract_id = contractId "
            f"where {blank('raw.' + raw_column)} is not null "
            f"and raw.{raw_column} not like '%1900%' and projects.{column} is null"
        )
    for raw_column, column in (("abc", "abc"), ("awardAmount", "award_amount")):
        unparsed[column] = count(
            f"select count(*) from raw join projects on contract_id = contractId "
            f"where {blank('raw.' + raw_column)} is not null and projects.{column} is null"
        )
    return {
        "projects": count("select count(*) from projects"),
        "placeholder_dates": placeholder,
        "budget_zero": count("select count(*) from raw where budget = 0"),
        "unparsed": unparsed,
        "contractor_without_id": count(
            "select count(*) from projects where contractor_raw is not null "
            "and len(contractor_ids) = 0"
        ),
        "joint_ventures": count("select count(*) from projects where len(contractor_ids) > 1"),
        "revoked": count(
            "select count(*) from projects where list_bool_or(list_transform(contractor_ids, "
            "c -> c.revoked))"
        ),
    }
