"""Load the current data's projects into Supabase's `projects` and `project_sites`, every one as
published: the fixed position, the published values the map's point files hold, the
description, and the fingerprint and retrieval date of the record the data came from. Reads the
latest published map files (data/public/vN/) and the raw file they were built from.

    uv run --package ghostwatch-pipeline python -m ghostwatch_pipeline.projects [--schema test]
"""

import argparse
import datetime as dt
import json
import time
from collections.abc import Iterator
from pathlib import Path

import duckdb
import numpy as np
from ghostwatch_core import mapformat as fmt
from ghostwatch_core.dpwh import RAW_COLUMNS, fingerprint
from ghostwatch_core.ledger.raw import RawSnapshot, open_raw

from ghostwatch_pipeline.paths import HF_SNAPSHOT, PUBLIC, SNAPSHOTS
from ghostwatch_pipeline.supabase import Supabase

FINGERPRINT_BATCH = 5000
PROJECTS_PER_REQUEST = 2000
SITES_PER_REQUEST = 5000


def fingerprints(raw: RawSnapshot) -> Iterator[list[dict]]:
    """Every project in the raw snapshot, as {contract_id, fingerprint}, in batches."""
    columns = ", ".join(f'"{c}"' for c in RAW_COLUMNS)
    cursor = duckdb.connect().execute(
        f"select {columns} from read_parquet(?) order by contractId", [str(raw.path)]
    )
    while rows := cursor.fetchmany(FINGERPRINT_BATCH):
        yield [
            {
                "contract_id": row[0],
                "fingerprint": fingerprint(dict(zip(RAW_COLUMNS, row, strict=True))),
            }
            for row in rows
        ]


def _number(value: np.generic) -> float | None:
    return None if np.isnan(value) else float(value)


def project_rows(
    folder: Path, fingerprint_of: dict[str, str], retrieved_at: str, published_at: str
) -> Iterator[dict]:
    """One `projects` row for each project of a published map folder, in position order."""
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    ids = (folder / "ids.txt").read_text(encoding="utf-8").splitlines()
    table = fmt.read_table(folder, "projects")
    descriptions = "".join(
        (folder / name).read_text(encoding="utf-8") for name in manifest["descriptions"]
    ).splitlines()
    if not len(ids) == len(descriptions) == manifest["counts"]["projects"]:
        raise ValueError("ids, descriptions and the manifest's count do not agree")
    for position, contract_id in enumerate(ids):
        fingerprint = fingerprint_of[contract_id]
        yield {
            "contract_id": contract_id,
            "position": position,
            "source": "huggingface",
            "fingerprint": fingerprint,
            "retrieved_at": retrieved_at,
            "published_at": published_at,
            "published_fingerprint": fingerprint,
            "published_retrieved_at": retrieved_at,
            "award": _number(table["award"][position]),
            "red_flags": int(table["red_flags"][position]),
            "band": int(table["band"][position]),
            "category_group": int(table["category_group"][position]),
            "project_status": int(table["status"][position]),
            "description": descriptions[position],
        }


def site_rows(folder: Path) -> Iterator[dict]:
    """One `project_sites` row for each site of a published map folder, in site order."""
    ids = (folder / "ids.txt").read_text(encoding="utf-8").splitlines()
    sites = fmt.read_table(folder, "sites")
    previous, within = -1, 0
    for row in range(len(sites["project"])):
        project = int(sites["project"][row])
        within = within + 1 if project == previous else 0
        previous = project
        yield {
            "contract_id": ids[project],
            "position": within,
            "longitude": _number(sites["lng"][row]),
            "latitude": _number(sites["lat"][row]),
            "barangay": int(sites["barangay"][row]),
            "municipality": int(sites["municipality"][row]),
            "province": int(sites["province"][row]),
            "region": int(sites["region"][row]),
            "water": int(sites["water"][row]),
        }


def _batches(rows: Iterator[dict], size: int) -> Iterator[list[dict]]:
    batch: list[dict] = []
    for row in rows:
        batch.append(row)
        if len(batch) == size:
            yield batch
            batch = []
    if batch:
        yield batch


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--schema", default="public", help="Supabase schema (test for trying)")
    args = parser.parse_args()
    published = [p for p in PUBLIC.glob("v*") if p.name[1:].isdigit() and (p / "ids.txt").exists()]
    if not published:
        raise SystemExit("no published map files: python -m ghostwatch_pipeline.publish")
    folder = max(published, key=lambda p: int(p.name[1:]))
    ledger = json.loads((SNAPSHOTS / folder.name / "manifest.json").read_text(encoding="utf-8"))
    db = Supabase(args.schema)
    started = time.monotonic()

    print("reading fingerprints", flush=True)
    fingerprint_of = {
        row["contract_id"]: row["fingerprint"]
        for batch in fingerprints(open_raw(HF_SNAPSHOT))
        for row in batch
    }
    published_at = dt.datetime.now(dt.UTC).replace(microsecond=0).isoformat()
    total = 0
    rows = project_rows(folder, fingerprint_of, ledger["retrieved_at"], published_at)
    for batch in _batches(rows, PROJECTS_PER_REQUEST):
        db.upsert("projects", batch)
        total += len(batch)
        print(f"\r{total:,} projects", end="", flush=True)
    sites = 0
    for batch in _batches(site_rows(folder), SITES_PER_REQUEST):
        db.upsert("project_sites", batch)
        sites += len(batch)
        print(f"\r{total:,} projects, {sites:,} sites", end="", flush=True)
    print(f"\nLoaded {folder.name} in {time.monotonic() - started:.0f} s")


if __name__ == "__main__":
    main()
