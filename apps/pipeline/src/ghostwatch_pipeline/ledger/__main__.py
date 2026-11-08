"""Build the ledger from the raw snapshot into the next numbered snapshot:

uv run --package ghostwatch-pipeline python -m ghostwatch_pipeline.ledger
"""

import json
import time

from ghostwatch_pipeline.ledger.build import Inputs, build_snapshot
from ghostwatch_pipeline.ledger.raw import open_raw
from ghostwatch_pipeline.paths import HF_SNAPSHOT, PLACES, PSGC_DATAFILE, SNAPSHOTS


def main() -> None:
    start = time.monotonic()
    inputs = Inputs(raw=open_raw(HF_SNAPSHOT), places=PLACES, psgc=PSGC_DATAFILE)
    folder = build_snapshot(inputs, SNAPSHOTS)
    report = json.loads((folder / "report.json").read_text(encoding="utf-8"))
    print(f"wrote {folder} in {time.monotonic() - start:.0f} s")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
