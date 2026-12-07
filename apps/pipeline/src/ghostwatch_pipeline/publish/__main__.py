"""Publish the map's files from the latest ledger snapshot into data/public/<snapshot>/.

uv run --package ghostwatch-pipeline python -m ghostwatch_pipeline.publish [--snapshot vN]
"""

import argparse
import datetime as dt
import json
import time

from ghostwatch_pipeline.ledger.inspect import latest_snapshot
from ghostwatch_pipeline.paths import HF_SNAPSHOT, PLACES, PUBLIC, SNAPSHOTS
from ghostwatch_pipeline.publish import export
from ghostwatch_pipeline.publish import format as fmt


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--snapshot", help="ledger snapshot to publish (default: the latest)")
    args = parser.parse_args()
    ledger = SNAPSHOTS / args.snapshot if args.snapshot else latest_snapshot()
    if ledger is None or not ledger.is_dir():
        raise SystemExit("no ledger snapshot; build one with: python -m ghostwatch_pipeline.ledger")
    out = PUBLIC / ledger.name
    if out.exists():
        raise SystemExit(f"{out} already exists; a published snapshot is never replaced")

    # A project keeps the position an earlier snapshot gave it; a new one is added at the end.
    earlier = [
        p
        for p in PUBLIC.glob("v*")
        if p.name[1:].isdigit() and (p / "ids.txt").exists() and p.name != out.name
    ]
    order = None
    if earlier:
        previous = max(earlier, key=lambda p: int(p.name[1:]))
        order = (previous / "ids.txt").read_text(encoding="utf-8").splitlines()
        print(f"positions kept from {previous.name}")

    started = time.time()
    generated_at = dt.datetime.now(dt.UTC).replace(microsecond=0).isoformat()
    # Each project's record as the source holds it, from the raw file the ledger was built from.
    raw = HF_SNAPSHOT if HF_SNAPSHOT.exists() else None
    manifest = fmt.write(export.build(ledger, PLACES, generated_at, raw, order), out)
    print(json.dumps(manifest["counts"], indent=2))
    print(f"wrote {out} in {time.time() - started:.0f}s")


if __name__ == "__main__":
    main()
