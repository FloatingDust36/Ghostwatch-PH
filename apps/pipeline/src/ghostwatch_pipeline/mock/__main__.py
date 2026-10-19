"""Generate the mock public dataset into data/public/mock/.

uv run --package ghostwatch-pipeline python -m ghostwatch_pipeline.mock [--count N]
"""

import argparse
import json
import time
from pathlib import Path

from ghostwatch_pipeline.mock import generate, geography
from ghostwatch_pipeline.paths import PLACES, PUBLIC
from ghostwatch_pipeline.publish import format as fmt


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--count", type=int, help="number of projects (default: the real count)")
    parser.add_argument("--out", default=str(PUBLIC / "mock"))
    args = parser.parse_args()

    started = time.time()
    geo = geography.load(PLACES)  # built by: python -m ghostwatch_pipeline.places
    result = generate.generate(generate.load_profile(), geo, args.count)
    fmt.write(result.snapshot, Path(args.out))
    print(json.dumps(result.stats, ensure_ascii=False, indent=2))
    print(f"wrote {args.out} in {time.time() - started:.0f}s")


if __name__ == "__main__":
    main()
