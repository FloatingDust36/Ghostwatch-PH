"""Load the current data's fingerprints into Supabase's `known_projects`, so the admin screen can
tell whether an imported record is new, changed, or unchanged (A17; packages/core dpwh.py). Run
after each new ledger snapshot:

    uv run --package ghostwatch-pipeline python -m ghostwatch_pipeline.known [--schema test]
"""

import argparse
import time
from collections.abc import Iterator

import duckdb
from ghostwatch_core.dpwh import RAW_COLUMNS, fingerprint
from ghostwatch_core.ledger.raw import RawSnapshot, open_raw

from ghostwatch_pipeline.ledger.inspect import latest_snapshot
from ghostwatch_pipeline.paths import HF_SNAPSHOT
from ghostwatch_pipeline.supabase import Supabase

BATCH = 5000


def fingerprints(raw: RawSnapshot) -> Iterator[list[dict]]:
    """Every project in the raw snapshot, as {contract_id, fingerprint}, in batches."""
    columns = ", ".join(f'"{c}"' for c in RAW_COLUMNS)
    cursor = duckdb.connect().execute(
        f"select {columns} from read_parquet(?) order by contractId", [str(raw.path)]
    )
    while rows := cursor.fetchmany(BATCH):
        yield [
            {"contract_id": row[0], "fingerprint": fingerprint(dict(zip(RAW_COLUMNS, row)))}
            for row in rows
        ]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--schema", default="public", help="Supabase schema (test for trying)")
    args = parser.parse_args()
    snapshot = latest_snapshot()
    if snapshot is None:
        raise SystemExit("No ledger snapshot: build one with python -m ghostwatch_pipeline.ledger")
    db = Supabase(args.schema)
    started = time.monotonic()
    total = 0
    for batch in fingerprints(open_raw(HF_SNAPSHOT)):
        total += db.rpc("load_known_projects", {"p_rows": batch, "p_snapshot_id": snapshot.name})
        print(f"\r{total:,} projects", end="", flush=True)
    print(
        f"\nLoaded {total:,} fingerprints ({snapshot.name}) in {time.monotonic() - started:.0f} s"
    )


if __name__ == "__main__":
    main()
