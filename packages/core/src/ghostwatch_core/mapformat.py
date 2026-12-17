"""The public data format: constants, writer, and reader.

The web app reads these files (apps/web/src/data/). Change both sides together and bump
FORMAT_VERSION.
"""

import gzip
import json
import shutil
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from ghostwatch_core.ledger.record import BANDS, CATEGORY_GROUPS, STATUSES, band, category_group
from ghostwatch_core.ledger.redflags import CODES

__all__ = ["BANDS", "CATEGORY_GROUPS", "STATUSES", "band", "category_group"]

FORMAT_VERSION = 4
# The levels whose borders are published, and the file each goes in (borders/).
BORDER_FILES = {
    "region": "regions.json",
    "province": "provinces.json",
    "municipality": "municipalities.json",
    "barangay": "barangays.json",
}
CHUNK_SIZE = 500
# Each project's record exactly as the source holds it (a card's Sources), CHUNK_SIZE a file
# like details/, gzip-compressed: read only when someone opens it.
SOURCE_RECORDS = "source-records"
# Project descriptions per file, so each stays well under the site host's 25 MiB.
DESCRIPTION_PART_LINES = 100_000

# The ledger's red flag codes; bit k of projects.bin's red_flags is RED_FLAGS[k].
RED_FLAGS = list(CODES)
# Where a site's pin is (sites.bin water), from the ledger's components[].placed_by.
WATER = ["land", "municipal_waters", "far_offshore"]
NO_PIN = 255

NO_REGION = 255
NO_PROVINCE = 255
NO_MUNICIPALITY = 65535
NO_BARANGAY = 65535

# Column order is the byte order in each file: 4-byte columns first keeps every offset aligned.
PROJECT_COLUMNS = [
    ("award", "float32"),
    ("red_flags", "uint32"),
    ("band", "uint8"),
    ("category_group", "uint8"),
    ("status", "uint8"),
]
SITE_COLUMNS = [
    ("lng", "float32"),
    ("lat", "float32"),
    ("project", "uint32"),
    ("barangay", "uint16"),
    ("municipality", "uint16"),
    ("province", "uint8"),
    ("region", "uint8"),
    ("water", "uint8"),
]
TABLES = {"projects": PROJECT_COLUMNS, "sites": SITE_COLUMNS}


def red_flag_bits(codes: Iterable[str]) -> int:
    """The red_flags bitmask: one bit per kind of red flag, however often it is raised."""
    return sum(1 << RED_FLAGS.index(code) for code in set(codes))


@dataclass
class Snapshot:
    snapshot_id: str
    generated_at: str
    sources: list[dict]
    regions: list[str]  # lookups.regions; places.json regions share this order
    projects: dict[str, np.ndarray]  # one row per project, in index order
    sites: dict[str, np.ndarray]  # one row per site, ordered by project
    records: list[dict]  # full project records, in index order
    places: dict
    barangays: list[dict]
    barangay_outlines: list[dict] | None = None  # same order as barangays; optional
    # Full-detail municipality outlines, same order as places.json municipalities (None: no
    # outline), each with its barangays at full detail.
    municipality_outlines: list[dict | None] | None = None
    # Region and province outlines (as simplified together), same order as places.json.
    region_outlines: list[dict | None] | None = None
    province_outlines: list[dict | None] | None = None
    # The lines between the units of each level (BORDER_FILES keys), as [lng, lat] lists.
    borders: dict[str, list] | None = None
    # Each project's record exactly as the source holds it (JSON text), in index order. Called
    # once, while writing, so the records are never all held at once.
    source_records: Callable[[], Iterable[str]] | None = None


def outline(shape: Any) -> dict:
    """A barangay border in the barangay-outlines.json form, from a shapely (Multi)Polygon."""
    polygons = [shape] if shape.geom_type == "Polygon" else list(getattr(shape, "geoms", []))

    def ring(coords: Iterable[tuple[float, float]]) -> list[list[float]]:
        return [[round(x, 5), round(y, 5)] for x, y in coords]

    return {
        "bbox": [round(v, 5) for v in shape.bounds],
        "polygons": [
            [ring(p.exterior.coords), *(ring(hole.coords) for hole in p.interiors)]
            for p in polygons
            if p.geom_type == "Polygon"
        ],
    }


def _dumps(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def description_files(count: int) -> list[str]:
    """The descriptions' file names for this many projects, DESCRIPTION_PART_LINES lines each."""
    return [f"descriptions/{k:04d}.txt" for k in range(max(1, -(-count // DESCRIPTION_PART_LINES)))]


def description_parts(lines: list[str]) -> list[tuple[str, str]]:
    """(file name, text) of each part of the descriptions file, DESCRIPTION_PART_LINES lines each."""
    count = max(1, -(-len(lines) // DESCRIPTION_PART_LINES))
    return [
        (
            f"descriptions/{k:04d}.txt",
            "".join(lines[k * DESCRIPTION_PART_LINES : (k + 1) * DESCRIPTION_PART_LINES]),
        )
        for k in range(count)
    ]


def _one_line(text: str | None) -> str:
    return " ".join((text or "").split())


# A column in a table's file: its name, its type, where it starts, and its values.
Block = tuple[str, str, int, np.ndarray]


def _blocks(
    table: str, values_by_name: dict[str, np.ndarray], rows: int
) -> tuple[list[Block], int]:
    """The table's columns as little-endian blocks with their offsets, and the total size."""
    blocks: list[Block] = []
    offset = 0
    for name, dtype in TABLES[table]:
        values = np.asarray(values_by_name[name], dtype=np.dtype(dtype).newbyteorder("<"))
        if values.shape != (rows,):
            raise ValueError(f"{table} column {name} has shape {values.shape}, expected {rows}")
        blocks.append((name, dtype, offset, values))
        offset += -(-values.nbytes // 4) * 4  # pad each block to a multiple of 4 bytes
    return blocks, offset


def _table_bytes(blocks: list[Block], size: int) -> bytes:
    out = bytearray(size)
    for _, _, offset, values in blocks:
        out[offset : offset + values.nbytes] = values.tobytes()
    return bytes(out)


def table_file(table: str, values_by_name: dict[str, np.ndarray], rows: int) -> tuple[dict, bytes]:
    """projects.bin or sites.bin: the manifest's entry for the table, and the file's bytes."""
    blocks, size = _blocks(table, values_by_name, rows)
    return _table_entry(table, blocks, size), _table_bytes(blocks, size)


def _table_entry(table: str, blocks: list[Block], size: int) -> dict:
    return {
        "file": f"{table}.bin",
        "bytes": size,
        "columns": [{"name": n, "type": t, "offset": o} for n, t, o, _ in blocks],
    }


def write(snapshot: Snapshot, out: Path) -> dict:
    """Write a complete snapshot folder. Refuses to write over anything already there."""
    count = len(snapshot.records)
    project_of = np.asarray(snapshot.sites["project"], dtype=np.int64)
    if len(project_of) and (np.any(np.diff(project_of) < 0) or project_of.max() >= count):
        raise ValueError("sites must be ordered by project and name existing projects")
    tables = {
        "projects": _blocks("projects", snapshot.projects, count),
        "sites": _blocks("sites", snapshot.sites, len(project_of)),
    }

    on_map = ~np.isnan(np.asarray(snapshot.sites["lng"], dtype=np.float64))
    mapped = len(np.unique(project_of[on_map]))
    manifest = {
        "format_version": FORMAT_VERSION,
        "snapshot_id": snapshot.snapshot_id,
        "generated_at": snapshot.generated_at,
        "counts": {
            "projects": count,
            "sites": len(project_of),
            "mapped": mapped,
            "unmapped": count - mapped,
        },
        "chunk_size": CHUNK_SIZE,
        # The descriptions' files, in project order (each under the site host's file limit).
        "descriptions": description_files(count),
        "sources": snapshot.sources,
        "lookups": {
            "category_groups": CATEGORY_GROUPS,
            "regions": snapshot.regions,
            "red_flags": RED_FLAGS,
            "bands": BANDS,
            "water": WATER,
            "statuses": STATUSES,
        },
        **{table: _table_entry(table, blocks, size) for table, (blocks, size) in tables.items()},
    }

    outlines = snapshot.barangay_outlines
    if outlines is not None:
        if len(outlines) != len(snapshot.barangays):
            raise ValueError(f"{len(outlines)} outlines for {len(snapshot.barangays)} barangays")
        manifest["barangay_outlines"] = "barangay-outlines.json"
    towns = snapshot.municipality_outlines
    if towns is not None:
        if len(towns) != len(snapshot.places["municipalities"]):
            raise ValueError(f"{len(towns)} municipality outlines for the places' municipalities")
        manifest["municipality_outlines"] = "municipality-outlines"
    areas = {
        "region_outlines": (snapshot.region_outlines, "regions", "region-outlines"),
        "province_outlines": (snapshot.province_outlines, "provinces", "province-outlines"),
    }
    for key, (shapes, level, folder) in areas.items():
        if shapes is not None:
            if len(shapes) != len(snapshot.places[level]):
                raise ValueError(f"{len(shapes)} {key} for the places' {level}")
            manifest[key] = folder
    if snapshot.borders is not None:
        if set(snapshot.borders) != set(BORDER_FILES):
            raise ValueError(
                f"borders for {sorted(snapshot.borders)}, expected {list(BORDER_FILES)}"
            )
        manifest["borders"] = {level: f"borders/{name}" for level, name in BORDER_FILES.items()}
    if snapshot.source_records is not None:
        manifest["source_records"] = SOURCE_RECORDS

    if out.exists():
        raise FileExistsError(f"{out} already exists; a published snapshot is never replaced")
    # Written next to its final place and renamed when complete, so a failed run leaves no
    # half-written snapshot. A .partial folder is only ever an unfinished run of this function.
    final, out = out, out.with_name(out.name + ".partial")
    if out.exists():
        shutil.rmtree(out)
    (out / "details").mkdir(parents=True)

    for table, (blocks, size) in tables.items():
        (out / f"{table}.bin").write_bytes(_table_bytes(blocks, size))

    def write_text(name: str, text: str) -> None:
        (out / name).write_text(text, encoding="utf-8", newline="\n")

    write_text("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    write_text("places.json", _dumps(snapshot.places))
    write_text("barangays.json", _dumps(snapshot.barangays))
    if outlines is not None:
        write_text("barangay-outlines.json", _dumps(outlines))
    if towns is not None:
        (out / "municipality-outlines").mkdir()
        for k, town in enumerate(towns):
            if town is not None:
                write_text(f"municipality-outlines/{k:04d}.json", _dumps(town))
    for shapes, _, folder in areas.values():
        if shapes is not None:
            (out / folder).mkdir()
            for k, shape in enumerate(shapes):
                if shape is not None:
                    write_text(f"{folder}/{k:04d}.json", _dumps(shape))
    if snapshot.borders is not None:
        (out / "borders").mkdir()
        for level, name in BORDER_FILES.items():
            write_text(f"borders/{name}", _dumps({"lines": snapshot.borders[level]}))
    write_text("ids.txt", "".join(r["contract_id"] + "\n" for r in snapshot.records))
    (out / "descriptions").mkdir()
    lines = [_one_line(r["description"]) + "\n" for r in snapshot.records]
    for name, text in description_parts(lines):
        write_text(name, text)
    for chunk in range(0, count, CHUNK_SIZE):
        records = snapshot.records[chunk : chunk + CHUNK_SIZE]
        write_text(f"details/{chunk // CHUNK_SIZE:04d}.json", _dumps(records))
    if snapshot.source_records is not None:
        _write_source_records(snapshot.source_records(), out / SOURCE_RECORDS, count)
    out.rename(final)
    return manifest


def _write_source_records(texts: Iterable[str], folder: Path, count: int) -> None:
    """The source's records, CHUNK_SIZE a file (a JSON array), gzip-compressed."""
    folder.mkdir()
    written = 0
    part: list[str] = []

    def flush() -> None:
        name = folder / f"{written // CHUNK_SIZE:04d}.json.gz"
        name.write_bytes(gzip.compress(f"[{','.join(part)}]".encode(), 9, mtime=0))

    for text in texts:
        part.append(text)
        if len(part) == CHUNK_SIZE:
            flush()
            written += len(part)
            part = []
    if part:
        flush()
        written += len(part)
    if written != count:
        raise ValueError(f"{written} source records for {count} projects")


def decode_table(raw: bytes, manifest: dict, table: str) -> dict[str, np.ndarray]:
    """The columns of projects.bin or sites.bin, read as the web app does."""
    count = manifest["counts"][table]
    return {
        c["name"]: np.frombuffer(
            raw, dtype=np.dtype(c["type"]).newbyteorder("<"), count=count, offset=c["offset"]
        )
        for c in manifest[table]["columns"]
    }


def read_table(folder: Path, table: str) -> dict[str, np.ndarray]:
    """Read projects.bin or sites.bin back, as the web app does. Used by tests."""
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    return decode_table((folder / manifest[table]["file"]).read_bytes(), manifest, table)
