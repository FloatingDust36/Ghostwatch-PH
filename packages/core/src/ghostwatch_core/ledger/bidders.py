"""The bidders table: one row per project and bidder."""

import duckdb

from ghostwatch_core.ledger.counting import count as count_rows


def build_bidders(con: duckdb.DuckDBPyConnection) -> dict:
    """Create `bidders` from the `raw` and `provenance` views. Returns the build report's counts."""
    con.execute(
        """
        create table bidders as
        with listed as (
            select contractId, generate_subscripts(bidders, 1) as position, unnest(bidders) as b
            from raw
        )
        select
            contractId as contract_id,
            position,  -- order in the record, from 1
            nullif(trim(b.name), '') as bidder_name,
            nullif(trim(b.pcabId), '') as pcab_id,
            b.participation as participation,
            coalesce(b.isWinner, false) as is_winner,
            provenance.*
        from listed, provenance
        order by contract_id, position
        """
    )

    def count(sql: str) -> int:
        return count_rows(con, sql)

    rows = count("select count(*) from bidders")
    with_pcab = count("select count(*) from bidders where pcab_id is not null")
    return {
        "bidders": rows,
        "pcab_id_share": round(with_pcab / rows, 4) if rows else None,
        "projects_without_winner": count(
            "select count(*) from (select contract_id from bidders group by 1 "
            "having not bool_or(is_winner))"
        ),
    }
