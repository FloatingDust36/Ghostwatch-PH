"""Building the ledger into a numbered snapshot: every step in order, written as Parquet
with a manifest and a report.

`data/snapshots/v1/`, `v2/`, …: a snapshot is never overwritten. Rebuilding from the same raw data
with the same code gives byte-identical files: rows are written in a fixed order, by one thread,
and nothing in the files depends on when they were built.
"""

import json
from dataclasses import dataclass
from pathlib import Path

import duckdb
from ghostwatch_core.ledger.bidders import build_bidders
from ghostwatch_core.ledger.components import build_components
from ghostwatch_core.ledger.counting import count as count_rows
from ghostwatch_core.ledger.location import locate_projects
from ghostwatch_core.ledger.placenames import PlaceNames
from ghostwatch_core.ledger.projects import build_projects
from ghostwatch_core.ledger.raw import INGESTED_BY, RawSnapshot, connect, sha256_of
from ghostwatch_core.ledger.redflags import LabelCheck, build_red_flags
from ghostwatch_core.ledger.sites import BarangayShapes, place_components

from ghostwatch_pipeline.ledger.reference import geographic_provinces, read_barangay_shapes
from ghostwatch_pipeline.places.psgc import Psgc, read_psgc

# Each table and the order its rows are written in.
TABLES = {
    "projects": "contract_id",
    "bidders": "contract_id, position",
    "components": "contract_id, position",
}


class SnapshotExists(Exception):
    """A snapshot folder already exists: snapshots are never overwritten."""


@dataclass(frozen=True)
class Inputs:
    raw: RawSnapshot
    places: Path  # the official places build (NAMRIA shapes with PSA codes)
    psgc: Path  # PSA's PSGC publication datafile


@dataclass(frozen=True)
class Reference:
    """The official places the checks need, loaded once: enough for the whole ledger, or for
    checking projects one at a time from the admin screen."""

    psgc: Psgc
    names: PlaceNames
    shapes: BarangayShapes
    labels: LabelCheck

    @classmethod
    def load(cls, places: Path, psgc_path: Path) -> "Reference":
        psgc = read_psgc(psgc_path)
        names = PlaceNames.from_psgc(psgc)
        return cls(
            psgc=psgc,
            names=names,
            shapes=read_barangay_shapes(places / "barangays-detail.fgb"),
            labels=LabelCheck(names, geographic_provinces(places)),
        )


def next_snapshot_id(snapshots: Path) -> str:
    """The next free number: v1 when there are none."""
    numbers = [int(p.name[1:]) for p in snapshots.glob("v*") if p.is_dir() and p.name[1:].isdigit()]
    return f"v{max(numbers, default=0) + 1}"


def build(inputs: Inputs, snapshot_id: str) -> tuple[duckdb.DuckDBPyConnection, dict]:
    """Every step of the ledger, in order. Returns the connection holding the tables, and the
    build report."""
    con = connect(inputs.raw, snapshot_id)
    return con, build_with(con, Reference.load(inputs.places, inputs.psgc))


def build_with(con: duckdb.DuckDBPyConnection, reference: Reference) -> dict:
    """Every step of the ledger on the `raw` view of `con`, in order. Returns the build report."""
    report = {"projects": build_projects(con), "bidders": build_bidders(con)}
    report["components"] = build_components(con)
    report["placed"] = place_components(con, reference.shapes, reference.psgc, reference.names)
    report["location"] = locate_projects(con)
    report["red_flags"] = build_red_flags(con, reference.labels)
    return report


def write_snapshot(
    con: duckdb.DuckDBPyConnection, folder: Path, inputs: Inputs, report: dict
) -> dict:
    """Write the tables, `manifest.json`, and `report.json` into `folder`, which must not exist.
    Returns the manifest."""
    if folder.exists():
        raise SnapshotExists(f"{folder} already exists; snapshots are never overwritten")
    folder.mkdir(parents=True)
    con.execute("set threads = 1")  # one writer: the same row groups every time
    tables = {}
    for table, order in TABLES.items():
        path = folder / f"{table}.parquet"
        con.execute(
            f"copy (select * from {table} order by {order}) to '{path.as_posix()}' "
            "(format parquet, compression zstd)"
        )
        rows = count_rows(con, f"select count(*) from {table}")
        tables[table] = {"file": path.name, "rows": rows, "sha256": sha256_of(path)}
    raw = inputs.raw
    manifest = {
        "snapshot_id": folder.name,
        "source": raw.source,
        "license": raw.license,
        "url": raw.url,
        "retrieved_at": raw.retrieved_at.isoformat(),
        "raw_file": raw.path.name,
        "raw_sha256": raw.sha256,
        "places": inputs.places.name,
        "psgc_file": inputs.psgc.name,
        "psgc_sha256": sha256_of(inputs.psgc),
        "ingested_by": INGESTED_BY,
        "tables": tables,
    }
    for name, content in (("manifest.json", manifest), ("report.json", report)):
        (folder / name).write_text(
            json.dumps(content, indent=2, sort_keys=True, default=str) + "\n", encoding="utf-8"
        )
    return manifest


def build_snapshot(inputs: Inputs, snapshots: Path, snapshot_id: str | None = None) -> Path:
    """Build the ledger and write it as the next numbered snapshot (or `snapshot_id`). Returns
    its folder."""
    snapshot_id = snapshot_id or next_snapshot_id(snapshots)
    folder = snapshots / snapshot_id
    if folder.exists():
        raise SnapshotExists(f"{folder} already exists; snapshots are never overwritten")
    con, report = build(inputs, snapshot_id)
    write_snapshot(con, folder, inputs, report)
    return folder
