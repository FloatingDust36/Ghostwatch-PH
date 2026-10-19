"""Locations of the repo's data folders (all gitignored)."""

from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[4]
DATA = REPO_ROOT / "data"
RAW = DATA / "raw"
REFERENCE = DATA / "reference"
PUBLIC = DATA / "public"
SNAPSHOTS = DATA / "snapshots"  # the project ledger's numbered builds (A1)

HF_SNAPSHOT = RAW / "huggingface" / "2026-10-16" / "dpwh_transparency_data_all_details.parquet"
# Official places (ADR 0016): NAMRIA's shapes via HDX, PSA's codes (one PSGC release).
HDX_BOUNDARIES = RAW / "hdx" / "cod-ab-phl" / "2026-10-17"
PSGC_RELEASE = "2026-3Q"
PSGC_DATAFILE = RAW / "psa" / "psgc" / "2026-10-17" / "PSGC-3Q-2026-Publication-Datafile.xlsx"
PSGC_CHANGES = RAW / "psa" / "psgc" / "2026-10-17" / "PSGC-3Q-2026-Summary-of-Changes_0.xlsx"
PLACES = REFERENCE / "places" / f"psgc-{PSGC_RELEASE}"
