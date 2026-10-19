"""The components table: one row per component, labels as written (A1 step 3). Which site each one
belongs to is added in step 5.

A component's map point is kept only if it is in or near the Philippines: within the country's
outline (official places, ADR 0016) widened by a margin for coastal and offshore works. Anything
farther is no map point, and counted. (The record's top-level `coordinates` list repeats each
component's own point, so it isn't read.)
"""

import json
from pathlib import Path

import duckdb

from ghostwatch_pipeline.paths import PLACES

# Degrees (about 25 km): ports, causeways, and islets just off the outline still count.
COAST_MARGIN = 0.25


def philippine_bounds(places: Path = PLACES) -> tuple[float, float, float, float]:
    """The country's extent (west, south, east, north) from its official outline, widened by
    COAST_MARGIN."""
    geometry = json.loads((places / "country.geojson").read_text(encoding="utf-8"))["geometry"]
    xs, ys = [], []

    def walk(coords) -> None:
        if isinstance(coords[0], (int, float)):
            xs.append(coords[0])
            ys.append(coords[1])
        else:
            for part in coords:
                walk(part)

    walk(geometry["coordinates"])
    return (
        min(xs) - COAST_MARGIN,
        min(ys) - COAST_MARGIN,
        max(xs) + COAST_MARGIN,
        max(ys) + COAST_MARGIN,
    )


def build_components(
    con: duckdb.DuckDBPyConnection, bounds: tuple[float, float, float, float]
) -> dict:
    """Create `components` from the `raw` and `provenance` views. Returns the build report's
    counts."""
    west, south, east, north = bounds
    inside = (
        f"c.coordinates.longitude between {west} and {east} "
        f"and c.coordinates.latitude between {south} and {north}"
    )
    con.execute(
        f"""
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
            -- As labelled: they can be wrong (data-sources quirk 11); sites check them in step 7
            nullif(trim(c.region), '') as region,
            nullif(trim(c.province), '') as province,
            case when {inside} then c.coordinates.latitude end as latitude,
            case when {inside} then c.coordinates.longitude end as longitude,
            provenance.*
        from listed, provenance
        order by contract_id, position
        """
    )

    def count(sql: str) -> int:
        return con.execute(sql).fetchone()[0]

    return {
        "components": count("select count(*) from components"),
        "with_map_point": count("select count(*) from components where latitude is not null"),
        "points_outside_philippines": count(
            f"select count(*) from (select unnest(components) as c from raw) "
            f"where c.coordinates.latitude is not null and not ({inside})"
        ),
        "unlabelled": count(
            "select count(*) from components where region is null and province is null"
        ),
    }
