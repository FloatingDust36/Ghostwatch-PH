"""Put the ledger's place reference where the API can read it (A17, ADR 0031): PSA's names and
levels for every code in the release, and each city's or municipality's geographic province, as
one JSON file in Supabase's private `reference` bucket. Run after the places build changes:

    uv run --package ghostwatch-pipeline python -m ghostwatch_pipeline.reference
"""

import json

from ghostwatch_pipeline.ledger.reference import geographic_provinces
from ghostwatch_pipeline.paths import PLACES, PSGC_DATAFILE, PSGC_RELEASE
from ghostwatch_pipeline.places.psgc import read_psgc
from ghostwatch_pipeline.supabase import Supabase

BUCKET = "reference"
FILE = "places.json"


def bundle() -> dict:
    psgc = read_psgc(PSGC_DATAFILE)
    return {
        "psgc_release": PSGC_RELEASE,
        "source": "psa.gov.ph/classification/psgc (PSGC publication datafile); NAMRIA boundaries "
        "via HDX for the geographic provinces",
        "names": psgc.names,
        "levels": psgc.levels,
        "geographic": geographic_provinces(PLACES),
    }


def main() -> None:
    data = json.dumps(bundle(), ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    Supabase().upload(BUCKET, FILE, data, "application/json")
    print(f"Uploaded {BUCKET}/{FILE} ({len(data) / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
