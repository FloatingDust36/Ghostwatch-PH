"""The components table: one row per component, everything as written. Each component
is one site; where it is gets added by sites.py.

`components[].coordinates.latitude` / `.longitude` are kept exactly as written, wherever they
point: coordinates far from land are flagged later, never erased. The record's top-level
`coordinates` list repeats each component's coordinates, so it isn't read.
"""

import duckdb

from ghostwatch_core.ledger.counting import count as count_rows


def build_components(con: duckdb.DuckDBPyConnection) -> dict:
    """Create `components` from the `raw` and `provenance` views. Returns the build report's
    counts."""
    con.execute(
        """
        create table components as
        with listed as (
            select contractId, generate_subscripts(components, 1) as position,
                   unnest(components) as c
            from raw
        )
        select
            contractId as contract_id,
            nullif(trim(c.componentId), '') as component_id,
            position,  -- order in the record, from 1
            nullif(trim(c.description), '') as description,
            nullif(trim(c.infraType), '') as infra_type,
            nullif(trim(c.typeOfWork), '') as type_of_work,
            -- As labelled: they can disagree with the coordinates (red flags, step 6)
            nullif(trim(c.region), '') as region_label,
            nullif(trim(c.province), '') as province_label,
            c.coordinates.latitude as latitude,
            c.coordinates.longitude as longitude,
            provenance.*
        from listed, provenance
        order by contract_id, position
        """
    )

    def count(sql: str) -> int:
        return count_rows(con, sql)

    return {
        "components": count("select count(*) from components"),
        "with_coordinates": count("select count(*) from components where latitude is not null"),
        "unlabelled": count(
            "select count(*) from components where region_label is null and province_label is null"
        ),
    }
