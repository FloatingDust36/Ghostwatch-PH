"""Measure the real snapshot's distributions, so the mock dataset can mirror them.

Writes profile.json next to this file: aggregate counts and rates only, never project records.
Run once (or after a new snapshot):

    uv run --package ghostwatch-pipeline python -m ghostwatch_pipeline.mock.profile
"""

import json
from pathlib import Path

import duckdb

from ghostwatch_pipeline.paths import HF_SNAPSHOT

PROFILE = Path(__file__).with_name("profile.json")


def counts(con: duckdb.DuckDBPyConnection, column: str) -> dict[str, int]:
    rows = con.execute(
        f"select coalesce(cast(\"{column}\" as varchar), '') v, count(*) n "
        "from p group by 1 order by n desc, v"
    ).fetchall()
    return {v: n for v, n in rows}


def present(values: dict[str, int]) -> dict[str, int]:
    return {k: v for k, v in values.items() if k not in ("", "None")}


def rate(con: duckdb.DuckDBPyConnection, condition: str) -> float:
    return round(con.execute(f"select avg(({condition})::int) from p").fetchone()[0], 4)


def build(parquet: Path = HF_SNAPSHOT) -> dict:
    con = duckdb.connect()
    con.execute(f"create view p as select * from read_parquet('{parquet.as_posix()}')")
    deos = con.execute(
        "select region, province, count(*) n from p group by 1, 2 order by 1, n desc, 2"
    ).fetchall()
    bidders = con.execute(
        "select least(len(bidders), 8) k, count(*) from p "
        "where status <> 'For Procurement' group by 1 order by 1"
    ).fetchall()
    return {
        "source": {
            "dataset": "bettergovph/dpwh-transparency-data (all_details), CC0-1.0",
            "snapshot_as_of": "2026-01-22",
            "retrieved_at": "2026-10-16",
        },
        "projects": con.execute("select count(*) from p").fetchone()[0],
        "category": counts(con, "category"),
        "status": counts(con, "status"),
        "region": counts(con, "region"),
        "infra_year": counts(con, "infraYear"),
        # Missing values ("None" text or null) belong to the For Procurement projects; the
        # generator recreates them as null, so they are left out of these distributions.
        "source_of_funds": present(counts(con, "sourceOfFunds")),
        "program_name": present(counts(con, "programName")),
        "deo": [{"region": r, "deo": d, "count": n} for r, d, n in deos],
        "bidders_per_project": {str(k): n for k, n in bidders},
        "rates": {
            "coordinates": rate(con, "latitude is not null and longitude is not null"),
            "date_of_award_missing": rate(con, "dateOfAward is null or dateOfAward = ''"),
            "has_images": rate(con, "coalesce(hasImages, false)"),
            "contract_agreement_url": rate(con, "coalesce(contractAgreement, '') <> ''"),
            "notice_of_award_url": rate(con, "coalesce(noticeOfAward, '') <> ''"),
            "notice_to_proceed_url": rate(con, "coalesce(noticeToProceed, '') <> ''"),
            "advertisement_url": rate(con, "coalesce(advertisement, '') <> ''"),
        },
    }


def main() -> None:
    profile = build()
    PROFILE.write_text(json.dumps(profile, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"wrote {PROFILE} ({profile['projects']} projects profiled)")


if __name__ == "__main__":
    main()
