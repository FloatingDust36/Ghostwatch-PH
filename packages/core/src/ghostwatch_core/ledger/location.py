"""Where each project is: every region and province its components are placed in, and
how it was located. The handling office (`office_region`, `office`) is never used: it says who
handles the project, not where it is built.

`location_method`:
- `coordinates`: at least one component placed from its `components[].coordinates.latitude` /
  `.longitude` (on land, or in the water within 15 km at the nearest barangay; far
  offshore counts at its labels);
- `labels`: none placed from coordinates, at least one from `components[].province` /
  `components[].region`;
- `none`: no component placed anywhere (including projects with no components).
"""

import duckdb

from ghostwatch_core.ledger.counting import count as count_rows

FROM_COORDINATES = ("coordinates", "municipal_waters")


def locate_projects(con: duckdb.DuckDBPyConnection) -> dict:
    """Add `regions`, `provinces`, and `location_method` to `projects` (from the placed
    `components`). Returns the build report's counts."""
    coordinates = ", ".join(f"'{by}'" for by in FROM_COORDINATES)
    provenance = ("source", "snapshot_id", "retrieved_at", "ingested_by")
    con.execute(
        f"""
        create or replace table projects as
        with placed as (
            select contract_id,
                   list(distinct psgc_region order by psgc_region)
                       filter (where psgc_region is not null) as regions,
                   list(distinct psgc_province order by psgc_province)
                       filter (where psgc_province is not null) as provinces,
                   bool_or(placed_by in ({coordinates})) as from_coordinates,
                   bool_or(placed_by = 'labels') as from_labels
            from components group by contract_id
        )
        select p.* exclude ({", ".join(provenance)}),
               coalesce(placed.regions, []) as regions,
               coalesce(placed.provinces, []) as provinces,
               case when placed.from_coordinates then 'coordinates'
                    when placed.from_labels then 'labels'
                    else 'none' end as location_method,
               {", ".join(f"p.{name}" for name in provenance)}
        from projects p left join placed using (contract_id)
        order by contract_id
        """
    )

    def count(sql: str) -> int:
        return count_rows(con, sql)

    return {
        "location_method": dict(
            con.execute("select location_method, count(*) from projects group by 1").fetchall()
        ),
        "projects_in_several_provinces": count(
            "select count(*) from projects where len(provinces) > 1"
        ),
        "projects_in_several_regions": count(
            "select count(*) from projects where len(regions) > 1"
        ),
    }
