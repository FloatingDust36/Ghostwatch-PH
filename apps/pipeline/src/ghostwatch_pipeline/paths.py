"""Locations of the repo's data folders (all gitignored)."""

from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[4]
DATA = REPO_ROOT / "data"
RAW = DATA / "raw"
REFERENCE = DATA / "reference"
PUBLIC = DATA / "public"

HF_SNAPSHOT = RAW / "huggingface" / "2026-10-16" / "dpwh_transparency_data_all_details.parquet"
BOUNDARIES = REFERENCE / "barangay-boundaries" / "v2026.4.13.0"
