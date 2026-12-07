"""Turn a ledger snapshot and the official places into the map's public files (docs/public-data.md).

Every project, site, and red flag comes from the ledger as it is; nothing is guessed or filled in.
Projects are in contract ID order; sites are the components, in their project's record order.
"""

import json
from collections.abc import Callable, Iterator
from pathlib import Path

import duckdb
import numpy as np
from ghostwatch_core.ledger.raw import sha256_of
from ghostwatch_core.ledger.record import (
    BIDDER_FIELDS,
    PROJECT_FIELDS,
    PROVENANCE,
    SITE_FIELDS,
    project_record,
    water,
)

from ghostwatch_pipeline.publish import format as fmt
from ghostwatch_pipeline.publish import geography


def _rows(con: duckdb.DuckDBPyConnection, sql: str) -> list[dict]:
    cursor = con.execute(sql)
    names = [d[0] for d in cursor.description]
    return [dict(zip(names, row, strict=True)) for row in cursor.fetchall()]


def project_order(ids: list[str], order: list[str] | None) -> list[str]:
    """The projects in their positions in the map's files. A project keeps the position it was
    first given (`order`, the previous files' ids.txt); one that is new takes the next free
    position at the end, in contract ID order. With no `order`, contract ID order."""
    if order is None:
        return sorted(ids)
    if len(set(order)) != len(order):
        raise ValueError("a contract ID appears twice in the earlier order")
    present, known = set(ids), set(order)
    gone = [i for i in order if i not in present]
    if gone:
        raise ValueError(
            f"{len(gone)} projects in the earlier files are not in the ledger "
            f"(first: {gone[0]}); a project's position is never reused"
        )
    return [*order, *sorted(present - known)]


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


def dpwh_source(ledger: Path) -> dict:
    manifest = json.loads((ledger / "manifest.json").read_text(encoding="utf-8"))
    return {
        "name": "DPWH Transparency data (BetterGov snapshot), ledger snapshot "
        + manifest["snapshot_id"],
        "url": manifest["url"],
        "license": manifest["license"],
        "retrieved_at": manifest["retrieved_at"],
    }


def source_records(raw: Path, ledger: Path, ids: list[str]) -> Callable[[], Iterator[str]]:
    """Each project's record exactly as the raw file holds it, as JSON, in the order of `ids`.

    The raw file must be the very one the ledger was built from (its SHA-256), with one record for
    each project, by contract ID.
    """
    manifest = json.loads((ledger / "manifest.json").read_text(encoding="utf-8"))
    if sha256_of(raw) != manifest["raw_sha256"]:
        raise ValueError(f"{raw} is not the raw file ledger snapshot {ledger.name} was built from")

    def rows() -> Iterator[str]:
        cursor = duckdb.connect().execute(
            "select o.id, to_json(t) from "
            "(select id, row_number() over () as pos from (select unnest(?::varchar[]) as id)) o "
            "join read_parquet(?) t on t.contractId = o.id order by o.pos",
            [ids, str(raw)],
        )
        k = 0
        while batch := cursor.fetchmany(5000):
            for contract_id, text in batch:
                if k >= len(ids) or contract_id != ids[k]:
                    raise ValueError(f"raw record {contract_id} is not project {k}'s")
                k += 1
                yield text
        if k != len(ids):
            raise ValueError(f"{k} raw records for {len(ids)} projects")

    return rows


def build(
    ledger: Path,
    places: Path,
    generated_at: str,
    raw: Path | None = None,
    order: list[str] | None = None,
) -> fmt.Snapshot:
    """The public snapshot for one ledger snapshot folder (data/snapshots/vN/). With `raw`, the
    file the ledger was built from, each project's record as that file holds it too. With `order`,
    the contract IDs in the positions an earlier snapshot gave them (see `project_order`)."""
    con = duckdb.connect()
    for table in ("projects", "components", "bidders"):
        con.execute(
            f"create view {table} as select * from '{(ledger / f'{table}.parquet').as_posix()}'"
        )
    columns = ", ".join(PROJECT_FIELDS + PROVENANCE)
    projects = _rows(con, f"select {columns} from projects order by contract_id")
    place = {c: k for k, c in enumerate(project_order([p["contract_id"] for p in projects], order))}
    projects.sort(key=lambda p: place[p["contract_id"]])
    index = {p["contract_id"]: i for i, p in enumerate(projects)}
    components = _rows(
        con,
        f"select contract_id, {', '.join(SITE_FIELDS)} from components "
        "order by contract_id, position",
    )
    components.sort(key=lambda c: index[c["contract_id"]])  # sites go in project order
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
        record = project_record(project, sites_of[i], bidders_of[i])
        red_flags[i] = fmt.red_flag_bits(f["code"] for f in project["red_flags"])
        bands[i] = record["band"]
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
        source_records=(
            source_records(raw, ledger, [p["contract_id"] for p in projects]) if raw else None
        ),
        **geography.map_places(geo),
    )
