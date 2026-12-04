"""The record's red flags (A1 step 6; detection.md group A; ADR 0020, ADR 0021).

Every gap or disagreement in a project's record becomes a red flag with its evidence. Every check
runs on its own: one failing never stops another. Each red flag says which component it is about
(its `position`, or none for the whole project), which DPWH field, the value as written, and what
the check found.

A component's `components[].province` and `components[].region` are checked against where its
coordinates are placed, only when that placement is sure enough: inside a barangay shape, or in the
water within 15 km of one (municipal waters). A label agrees when it names that place or one it is
in, including a city in no province labelled with the province it lies in ("DAVAO DEL SUR" for
Davao City), a divided province by its old name ("MAGUINDANAO"), and the capital region written in
the province field ("METROPOLITAN MANILA").
"""

import duckdb

from ghostwatch_core.dpwh import FILLED, data_gaps
from ghostwatch_core.ledger.placenames import PlaceNames
from ghostwatch_core.ledger.sites import MUNICIPAL_WATERS_M, PROVINCE_LABEL, REGION_LABEL, load

# Placements sure enough to judge a label by (ADR 0021: not beyond 15 km offshore).
CHECKED = ("coordinates", "municipal_waters")
CODES = (
    "no_components",
    "no_coordinates",
    "far_offshore",
    "province_empty",
    "region_empty",
    "location_mismatch",
    "placeholder_date",
    "budget_zero",
    "completed_before_start",
    "awarded_before_advertised",
    "award_above_ceiling",
    "near_ceiling",
    "few_bidders",
    "missing_data",
    "no_photos",
)


class LabelCheck:
    """Whether a component's labels name the place its coordinates are in."""

    def __init__(self, names: PlaceNames, geographic: dict[str, str]):
        self.names = names
        self.geographic = geographic

    def around(self, codes: tuple[str | None, ...]) -> set[str]:
        """The placed place and every place it is in, with a city's geographic province."""
        found: set[str] = set()
        for code in codes:
            if code and code in self.names.places:
                found |= self.names.ancestors(code)
                town = self.names.places[code].municipality
                if town and town in self.geographic:
                    found.add(self.geographic[town])
        return found

    def agrees(self, label: str, levels: tuple[str, ...], around: set[str]) -> bool:
        return any(code in around for code in self.names.label(label, levels))

    def name(self, code: str | None) -> str | None:
        return self.names.places[code].name if code in self.names.places else code

    def province_found(self, municipality: str | None, province: str | None, region: str) -> str:
        """Where the coordinates are, as a province: a city in no province is named by the province
        it lies in, or else by itself."""
        if province is None and municipality in self.geographic:
            province = self.geographic[municipality]
        return self.name(province or municipality or region) or ""


def component_flags(row: tuple, check: LabelCheck) -> list[tuple]:
    """One component's red flags, as (component, code, field, value, found)."""
    (
        position,
        latitude,
        longitude,
        province_label,
        region_label,
        barangay,
        municipality,
        province,
        region,
        placed_by,
        water_m,
    ) = row
    flags = []
    if latitude is None or longitude is None:
        flags.append((position, "no_coordinates", "components[].coordinates", None, None))
    elif water_m is not None and water_m > MUNICIPAL_WATERS_M:
        flags.append(
            (
                position,
                "far_offshore",
                "components[].coordinates",
                f"{latitude}, {longitude}",
                f"{water_m} m from the nearest barangay",
            )
        )
    if province_label is None:
        flags.append((position, "province_empty", "components[].province", None, None))
    if region_label is None:
        flags.append((position, "region_empty", "components[].region", None, None))
    if placed_by in CHECKED:
        around = check.around((barangay, municipality, province, region))
        if province_label is not None and not check.agrees(province_label, PROVINCE_LABEL, around):
            flags.append(
                (
                    position,
                    "location_mismatch",
                    "components[].province",
                    province_label,
                    check.province_found(municipality, province, region),
                )
            )
        if region_label is not None and not check.agrees(region_label, REGION_LABEL, around):
            flags.append(
                (
                    position,
                    "location_mismatch",
                    "components[].region",
                    region_label,
                    check.name(region),
                )
            )
    return flags


# The raw columns the gap flags read.
GAP_COLUMNS = (
    "contractId", "status", "infraYear", "totalImages", "completionDate",
    *(field for field, _ in FILLED),
)  # fmt: skip


def gap_flags(con: duckdb.DuckDBPyConnection) -> list[tuple]:
    """The red flags for what DPWH leaves empty (ADR 0069), one a missing field."""
    columns = ", ".join(f'"{c}"' for c in GAP_COLUMNS)
    cursor = con.execute(f"select {columns} from raw")
    rows: list[tuple] = []
    while batch := cursor.fetchmany(20_000):
        for values in batch:
            record = dict(zip(GAP_COLUMNS, values, strict=True))
            rows.extend(
                (record["contractId"], None, gap["flag"], gap["field"], None, None)
                for gap in data_gaps(record)
                if gap["flag"]
            )
    return rows


def build_red_flags(con: duckdb.DuckDBPyConnection, check: LabelCheck) -> dict:
    """Add `red_flags` to `projects` (from `raw`, `projects`, `bidders`, and the placed
    `components`).
    Returns the build report's count for each code."""
    rows: list[tuple] = []

    def project_flags(sql: str) -> None:
        for contract_id, code, field, value, found in con.execute(sql).fetchall():
            rows.append((contract_id, None, code, field, value, found))

    project_flags(
        "select contractId, 'no_components', 'components[]', null, null from raw "
        "where components is null or len(components) = 0"
    )
    for column in ("advertisementDate", "bidSubmissionDeadline"):
        project_flags(
            f"select contractId, 'placeholder_date', '{column}', {column}, 'a stand-in date, "
            f"not a real one' from raw where {column} like '%1900%'"
        )
    project_flags(
        "select contractId, 'budget_zero', 'budget', '0', 'not recorded' from raw where budget = 0"
    )
    project_flags(
        "select contract_id, 'completed_before_start', 'completionDate', "
        "completion_date::varchar, 'startDate ' || start_date::varchar from projects "
        "where completion_date < start_date"
    )
    project_flags(
        "select contract_id, 'awarded_before_advertised', 'dateOfAward', "
        "date_of_award::varchar, 'advertisementDate ' || advertisement_date::varchar "
        "from projects where date_of_award < advertisement_date"
    )
    # The ceiling is the Approved Budget for the Contract (RA 9184 Sec. 31).
    project_flags(
        "select contract_id, 'award_above_ceiling', 'awardAmount', award_amount::varchar, "
        "'abc ' || abc::varchar from projects where abc > 0 and award_amount > abc"
    )
    project_flags(
        "select contract_id, 'near_ceiling', 'awardAmount', award_amount::varchar, "
        "'abc ' || abc::varchar from projects "
        "where abc > 0 and award_amount >= abc * 0.99 and award_amount <= abc"
    )
    project_flags(
        "select contract_id, 'few_bidders', 'bidders[]', '1', null "
        "from bidders group by contract_id having count(*) = 1"
    )
    rows.extend(gap_flags(con))
    for contract_id, *row in con.execute(
        "select contract_id, position, latitude, longitude, province_label, region_label, "
        "psgc_barangay, psgc_municipality, psgc_province, psgc_region, placed_by, water_m "
        "from components order by contract_id, position"
    ).fetchall():
        rows.extend((contract_id, *flag) for flag in component_flags(tuple(row), check))

    load(
        con,
        "flag_rows",
        ["contract_id", "component", "code", "field", "value", "found"],
        ["varchar", "integer", "varchar", "varchar", "varchar", "varchar"],
        rows,
    )
    provenance = ("source", "snapshot_id", "retrieved_at", "ingested_by")
    con.execute(
        f"""
        create or replace table projects as
        with flags as (
            select contract_id,
                   list({{'code': code, 'component': component, 'field': field,
                          'value': value, 'found': found}}
                        order by component nulls first, code, field) as red_flags
            from flag_rows group by contract_id
        )
        select p.* exclude ({", ".join(provenance)}),
               coalesce(flags.red_flags, []) as red_flags,
               {", ".join(f"p.{name}" for name in provenance)}
        from projects p left join flags using (contract_id)
        order by contract_id
        """
    )
    counts = dict(con.execute("select code, count(*) from flag_rows group by code").fetchall())
    report = {code: counts.get(code, 0) for code in CODES}
    report["location_mismatch_by_field"] = dict(
        con.execute(
            "select field, count(*) from flag_rows where code = 'location_mismatch' group by field"
        ).fetchall()
    )
    report["projects_with_red_flags"] = con.execute(
        "select count(*) from projects where len(red_flags) > 0"
    ).fetchone()[0]
    return report
