"""The public data format: constants, writer, and reader. Spec: docs/public-data.md.

The web app reads these files (apps/web/src/data/). Change both sides together and bump
FORMAT_VERSION.
"""

import json
import shutil
from dataclasses import dataclass
from pathlib import Path

import numpy as np

FORMAT_VERSION = 1
CHUNK_SIZE = 500

CATEGORY_GROUPS = [
    "Buildings and Facilities",
    "Roads",
    "Flood Control and Drainage",
    "Bridges",
    "Water Provision and Storage",
    "Other",
]
SIGNALS = [
    "few_bidders",
    "near_ceiling",
    "fast_finish",
    "near_duplicate",
    "concentration",
    "doc_mismatch",
]
BANDS = ["Nothing unusual", "A few signals", "Worth a closer look"]

NOT_SCORED = 255  # score and band sentinel
NO_REGION = 255
NO_MUNICIPALITY = 65535
SCORE_SCALE = 250  # score byte 0–250 maps to 0.0–1.0

# Column order is the byte order in points.bin: 4-byte columns first keeps every offset aligned.
POINT_COLUMNS = [
    ("lng", "float32"),
    ("lat", "float32"),
    ("award", "float32"),
    ("signals", "uint16"),
    ("municipality", "uint16"),
    ("score", "uint8"),
    ("band", "uint8"),
    ("category_group", "uint8"),
    ("region", "uint8"),
]


def category_group(category: str | None) -> str:
    """Group the messy raw category (184 values in the real data) by its leading word."""
    first = (category or "").split(":")[0].split(",")[0].strip().lower()
    for group in CATEGORY_GROUPS[:-1]:
        if first and group.lower().startswith(first.split()[0]):
            return group
    return "Other"


def encode_score(score: float | None) -> int:
    return NOT_SCORED if score is None else round(min(max(score, 0.0), 1.0) * SCORE_SCALE)


@dataclass
class Snapshot:
    kind: str  # "mock" or "real"
    snapshot_id: str
    generated_at: str
    sources: list[dict]
    regions: list[str]  # lookups.regions; places.json regions share this order
    points: dict[str, np.ndarray]
    records: list[dict]  # full project records, in index order
    places: dict
    barangays: list[dict]
    barangay_outlines: list[dict] | None = None  # same order as barangays; optional


def outline(shape) -> dict:
    """A barangay border in the barangay-outlines.json form, from a shapely (Multi)Polygon."""
    polygons = [shape] if shape.geom_type == "Polygon" else list(getattr(shape, "geoms", []))

    def ring(coords) -> list[list[float]]:
        return [[round(x, 5), round(y, 5)] for x, y in coords]

    return {
        "bbox": [round(v, 5) for v in shape.bounds],
        "polygons": [
            [ring(p.exterior.coords), *(ring(hole.coords) for hole in p.interiors)]
            for p in polygons
            if p.geom_type == "Polygon"
        ],
    }


def _dumps(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def _one_line(text: str | None) -> str:
    return " ".join((text or "").split())


def write(snapshot: Snapshot, out: Path) -> dict:
    """Write a complete snapshot folder, replacing an earlier build of the same snapshot."""
    count = len(snapshot.records)
    columns, offset = [], 0
    for name, dtype in POINT_COLUMNS:
        values = np.asarray(snapshot.points[name], dtype=np.dtype(dtype).newbyteorder("<"))
        if values.shape != (count,):
            raise ValueError(f"points column {name} has shape {values.shape}, expected {count}")
        columns.append((name, dtype, offset, values))
        offset += -(-values.nbytes // 4) * 4  # pad each block to a multiple of 4 bytes

    mapped = int(np.count_nonzero(~np.isnan(snapshot.points["lng"])))
    manifest = {
        "format_version": FORMAT_VERSION,
        "kind": snapshot.kind,
        "snapshot_id": snapshot.snapshot_id,
        "generated_at": snapshot.generated_at,
        "counts": {"projects": count, "mapped": mapped, "unmapped": count - mapped},
        "chunk_size": CHUNK_SIZE,
        "sources": snapshot.sources,
        "lookups": {
            "category_groups": CATEGORY_GROUPS,
            "regions": snapshot.regions,
            "signals": SIGNALS,
            "bands": BANDS,
        },
        "points": {
            "file": "points.bin",
            "bytes": offset,
            "columns": [{"name": n, "type": t, "offset": o} for n, t, o, _ in columns],
        },
    }

    outlines = snapshot.barangay_outlines
    if outlines is not None:
        if len(outlines) != len(snapshot.barangays):
            raise ValueError(f"{len(outlines)} outlines for {len(snapshot.barangays)} barangays")
        manifest["barangay_outlines"] = "barangay-outlines.json"

    if out.exists():
        if not (out / "manifest.json").exists():
            raise FileExistsError(f"{out} exists but is not a snapshot folder; not replacing it")
        shutil.rmtree(out)
    (out / "details").mkdir(parents=True)

    with open(out / "points.bin", "wb") as f:
        for _, _, block_offset, values in columns:
            f.seek(block_offset)
            f.write(values.tobytes())
        f.truncate(offset)

    def write_text(name: str, text: str) -> None:
        (out / name).write_text(text, encoding="utf-8", newline="\n")

    write_text("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    write_text("places.json", _dumps(snapshot.places))
    write_text("barangays.json", _dumps(snapshot.barangays))
    if outlines is not None:
        write_text("barangay-outlines.json", _dumps(outlines))
    write_text("ids.txt", "".join(r["contract_id"] + "\n" for r in snapshot.records))
    write_text(
        "descriptions.txt", "".join(_one_line(r["description"]) + "\n" for r in snapshot.records)
    )
    for chunk in range(0, count, CHUNK_SIZE):
        records = snapshot.records[chunk : chunk + CHUNK_SIZE]
        write_text(f"details/{chunk // CHUNK_SIZE:04d}.json", _dumps(records))
    return manifest


def read_points(folder: Path) -> dict[str, np.ndarray]:
    """Read points.bin back, as the web app does. Used by tests."""
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    raw = (folder / "points.bin").read_bytes()
    count = manifest["counts"]["projects"]
    return {
        c["name"]: np.frombuffer(
            raw, dtype=np.dtype(c["type"]).newbyteorder("<"), count=count, offset=c["offset"]
        )
        for c in manifest["points"]["columns"]
    }
