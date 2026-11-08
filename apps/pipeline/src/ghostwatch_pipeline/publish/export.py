"""Turn a ledger snapshot and the official places into the map's public files (docs/public-data.md).

Every project, site, and red flag comes from the ledger as it is; nothing is guessed or filled in.
Projects are in contract ID order; sites are the components, in their project's record order.
"""

import datetime as dt
import decimal
import json
from pathlib import Path

import duckdb
import numpy as np

from ghostwatch_pipeline.publish import format as fmt
from ghostwatch_pipeline.publish import geography

PROJECT_FIELDS = (
    "contract_id", "description", "category", "status", "procurement_status", "infra_year",
    "program_name", "source_of_funds", "budget", "abc", "award_amount", "advertisement_date",
    "bid_submission_deadline", "date_of_award", "contract_effectivity_date", "start_date",
    "completion_date", "expiry_date", "progress", "contractor_raw", "contractor_ids",
    "office_region", "office", "location_method", "contract_agreement_url", "notice_of_award_url",
    "notice_to_proceed_url", "advertisement_url", "has_images", "total_images", "report_count",
    "red_flags",
)  # fmt: skip
PROVENANCE = ("source", "snapshot_id", "retrieved_at")  # last in each record, as in the ledger
SITE_FIELDS = (
    "position", "component_id", "description", "infra_type", "type_of_work", "region_label",
    "province_label", "latitude", "longitude", "psgc_barangay", "psgc_municipality",
    "psgc_province", "psgc_region", "placed_level", "placed_by", "water_m",
)  # fmt: skip
BIDDER_FIELDS = ("bidder_name", "pcab_id", "participation", "is_winner")


def _plain(value):
    """A ledger value as JSON: decimals as numbers, dates as YYYY-MM-DD, times in ISO form. The
    ledger's times are UTC without a zone, so they are marked UTC."""
    if isinstance(value, decimal.Decimal):
        return float(value)
    if isinstance(value, dt.datetime):
        return (value if value.tzinfo else value.replace(tzinfo=dt.UTC)).isoformat()
    if isinstance(value, dt.date):
        return value.isoformat()
    if isinstance(value, list):
        return [_plain(v) for v in value]
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    return value


def _rows(con: duckdb.DuckDBPyConnection, sql: str) -> list[dict]:
    cursor = con.execute(sql)
    names = [d[0] for d in cursor.description]
    return [dict(zip(names, row, strict=True)) for row in cursor.fetchall()]


class Places:
    """Indexes into the map's place lists, by PSA code."""

    def __init__(self, geo: geography.Geography):
        self.geo = geo
        self.region = {r.psgc: k for k, r in enumerate(geo.regions)}
        self.province = {p.psgc: k for k, p in enumerate(geo.provinces) if p.psgc}
        self.municipality = {t.psgc: k for k, t in enumerate(geo.towns)}
        self.barangay = {b.psgc: k for k, b in enumerate(geo.barangays) if b.psgc}

    def site(self, component: dict) -> tuple[int, int, int, int]:
        """(barangay, municipality, province, region) indexes for a placed component.

        With a city or municipality, the province and region are the ones the map lists it under
        (a city in no province under the province it lies in), so area counts nest. Without one,
        they are the ledger's own (the place the component's labels name)."""
        municipality = self.municipality.get(component["psgc_municipality"])
        if municipality is not None:
            province = self.geo.towns[municipality].parent
            region = self.geo.provinces[province].parent
            barangay = self.barangay.get(component["psgc_barangay"], fmt.NO_BARANGAY)
            return barangay, municipality, province, region
        return (
            fmt.NO_BARANGAY,
            fmt.NO_MUNICIPALITY,
            self.province.get(component["psgc_province"], fmt.NO_PROVINCE),
            self.region.get(component["psgc_region"], fmt.NO_REGION),
        )


def water(component: dict) -> int:
    """Where the pin is: on land, in municipal waters, or far offshore (fmt.WATER), or no pin."""
    if component["latitude"] is None or component["longitude"] is None:
        return fmt.NO_PIN
    if component["placed_by"] == "coordinates":
        return fmt.WATER.index("land")
    if component["placed_by"] == "municipal_waters":
        return fmt.WATER.index("municipal_waters")
    return fmt.WATER.index("far_offshore")  # coordinates beyond 15 km count at labels (ADR 0024)


def dpwh_source(ledger: Path) -> dict:
    manifest = json.loads((ledger / "manifest.json").read_text(encoding="utf-8"))
    return {
        "name": "DPWH Transparency data (BetterGov snapshot), ledger snapshot "
        + manifest["snapshot_id"],
        "url": manifest["url"],
        "license": manifest["license"],
        "retrieved_at": manifest["retrieved_at"],
    }


def build(ledger: Path, places: Path, generated_at: str) -> fmt.Snapshot:
    """The public snapshot for one ledger snapshot folder (data/snapshots/vN/)."""
    con = duckdb.connect()
    for table in ("projects", "components", "bidders"):
        con.execute(
            f"create view {table} as select * from '{(ledger / f'{table}.parquet').as_posix()}'"
        )
    columns = ", ".join(PROJECT_FIELDS + PROVENANCE)
    projects = _rows(con, f"select {columns} from projects order by contract_id")
    index = {p["contract_id"]: i for i, p in enumerate(projects)}
    components = _rows(
        con,
        f"select contract_id, {', '.join(SITE_FIELDS)} from components "
        "order by contract_id, position",
    )
    bidders = _rows(
        con,
        f"select contract_id, {', '.join(BIDDER_FIELDS)} from bidders order by contract_id, position",
    )

    geo = geography.load(places)
    lookup = Places(geo)
    sites_of: list[list[dict]] = [[] for _ in projects]
    for c in components:
        sites_of[index[c["contract_id"]]].append({k: c[k] for k in SITE_FIELDS})
    bidders_of: list[list[dict]] = [[] for _ in projects]
    for b in bidders:
        bidders_of[index[b["contract_id"]]].append({k: b[k] for k in BIDDER_FIELDS})

    count = len(projects)
    red_flags = np.zeros(count, np.uint32)
    bands = np.zeros(count, np.uint8)
    records = []
    for i, project in enumerate(projects):
        codes = [f["code"] for f in project["red_flags"]]
        red_flags[i] = fmt.red_flag_bits(codes)
        bands[i] = fmt.band(len(set(codes)))
        record = {k: _plain(project[k]) for k in PROJECT_FIELDS}
        record["category_group"] = fmt.category_group(project["category"])
        record["band"] = int(bands[i])
        record["sites"] = _plain(sites_of[i])
        record["bidders"] = _plain(bidders_of[i])
        record.update({k: _plain(project[k]) for k in PROVENANCE})
        records.append(record)

    placed = [lookup.site(c) for c in components]
    nan = np.float32(np.nan)
    return fmt.Snapshot(
        snapshot_id=ledger.name,
        generated_at=generated_at,
        sources=[dpwh_source(ledger), *geography.sources(places)],
        projects={
            "award": np.array(
                [nan if p["award_amount"] is None else float(p["award_amount"]) for p in projects],
                np.float32,
            ),
            "red_flags": red_flags,
            "band": bands,
            "category_group": np.array(
                [fmt.CATEGORY_GROUPS.index(r["category_group"]) for r in records], np.uint8
            ),
            "status": np.array([fmt.STATUSES.index(p["status"]) for p in projects], np.uint8),
        },
        sites={
            "lng": np.array(
                [nan if c["longitude"] is None else c["longitude"] for c in components], np.float32
            ),
            "lat": np.array(
                [nan if c["latitude"] is None else c["latitude"] for c in components], np.float32
            ),
            "project": np.array([index[c["contract_id"]] for c in components], np.uint32),
            "barangay": np.array([p[0] for p in placed], np.uint16),
            "municipality": np.array([p[1] for p in placed], np.uint16),
            "province": np.array([p[2] for p in placed], np.uint8),
            "region": np.array([p[3] for p in placed], np.uint8),
            "water": np.array([water(c) for c in components], np.uint8),
        },
        records=records,
        **geography.map_places(geo),
    )
