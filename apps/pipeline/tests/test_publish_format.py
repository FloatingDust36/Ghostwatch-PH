"""The public data format (docs/public-data.md), checked on the published files of the latest
ledger snapshot (data/public/vN/). Run `python -m ghostwatch_pipeline.publish` first."""

import dataclasses
import json

import duckdb
import numpy as np
import pytest
from ghostwatch_pipeline.paths import PUBLIC, SNAPSHOTS
from ghostwatch_pipeline.publish import format as fmt

numbered = [p for p in SNAPSHOTS.glob("v*") if p.is_dir() and p.name[1:].isdigit()]
LEDGER = max(numbered, key=lambda p: int(p.name[1:]), default=None)
OUT = PUBLIC / LEDGER.name if LEDGER else None
pytestmark = pytest.mark.skipif(
    OUT is None or not (OUT / "manifest.json").exists(), reason="latest snapshot not published"
)


def load(name: str):
    return json.loads((OUT / name).read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def manifest() -> dict:
    return load("manifest.json")


@pytest.fixture(scope="module")
def published(manifest) -> fmt.Snapshot:
    """The published snapshot read back (records as their contract IDs only)."""
    ids = (OUT / "ids.txt").read_text(encoding="utf-8").splitlines()
    return fmt.Snapshot(
        snapshot_id=manifest["snapshot_id"],
        generated_at=manifest["generated_at"],
        sources=manifest["sources"],
        regions=manifest["lookups"]["regions"],
        projects=fmt.read_table(OUT, "projects"),
        sites=fmt.read_table(OUT, "sites"),
        records=[{"contract_id": i} for i in ids],
        places=load("places.json"),
        barangays=load("barangays.json"),
    )


def test_category_groups_of_every_real_category():
    projects = (LEDGER / "projects.parquet").as_posix()
    rows = duckdb.sql(f"select category, count(*) from '{projects}' group by 1").fetchall()
    groups: dict[str, int] = {}
    for category, count in rows:
        group = fmt.category_group(category)
        groups[group] = groups.get(group, 0) + count
    assert groups == {
        "Buildings and Facilities": 94_310,
        "Roads": 87_897,
        "Flood Control and Drainage": 34_055,
        "Bridges": 13_374,
        "Water Provision and Storage": 6_777,
        "Other": 12_008,  # mostly budget codes written as the category ("GAA 2025 SSP")
    }


def test_tables_are_aligned_blocks(manifest):
    for table, columns in fmt.TABLES.items():
        entry = manifest[table]
        assert [(c["name"], c["type"]) for c in entry["columns"]] == columns
        assert all(c["offset"] % 4 == 0 for c in entry["columns"])
        assert (OUT / entry["file"]).stat().st_size == entry["bytes"]


def test_project_level_files_line_up(published, manifest):
    count = len(published.records)
    assert len(published.projects["award"]) == count
    # Folders published before ADR 0032 have one descriptions.txt; later ones, parts.
    parts = manifest.get("descriptions", ["descriptions.txt"])
    text = "".join((OUT / p).read_text(encoding="utf-8") for p in parts)
    descriptions = text.split("\n")
    assert descriptions[-1] == "" and len(descriptions) - 1 == count  # one line each
    chunks = sorted((OUT / "details").iterdir())
    assert [c.name for c in chunks] == [f"{k:04d}.json" for k in range(-(-count // 500))]
    last = json.loads(chunks[-1].read_text(encoding="utf-8"))
    assert len(last) == (count % 500 or 500)
    assert last[-1]["contract_id"] == published.records[-1]["contract_id"]


def test_sites_are_ordered_by_project(published):
    assert (np.diff(published.sites["project"].astype(np.int64)) >= 0).all()


def test_sites_out_of_project_order_are_refused(published, tmp_path):
    sites = dict(published.sites)
    sites["project"] = sites["project"][::-1].copy()
    with pytest.raises(ValueError, match="ordered by project"):
        fmt.write(dataclasses.replace(published, sites=sites), tmp_path / "snapshot")
    assert not (tmp_path / "snapshot").exists()


def test_a_published_snapshot_is_never_replaced(published):
    before = (OUT / "manifest.json").stat().st_mtime_ns
    with pytest.raises(FileExistsError):
        fmt.write(published, OUT)
    assert (OUT / "manifest.json").stat().st_mtime_ns == before


def test_barangay_outlines_line_up_with_barangays(published, manifest):
    assert manifest["barangay_outlines"] == "barangay-outlines.json"
    outlines = load("barangay-outlines.json")
    assert len(outlines) == len(published.barangays) == 42_001
    for outline, barangay in zip(outlines, published.barangays, strict=True):
        west, south, east, north = outline["bbox"]
        lng, lat = barangay["center"]
        assert west <= lng <= east and south <= lat <= north
        assert all(ring[0] == ring[-1] for polygon in outline["polygons"] for ring in polygon)
    assert any(len(polygon) > 1 for o in outlines for polygon in o["polygons"])  # holes kept
    assert any(len(o["polygons"]) > 1 for o in outlines)  # parts kept


def test_one_full_detail_outline_per_municipality(published, manifest):
    assert manifest["municipality_outlines"] == "municipality-outlines"
    files = sorted((OUT / "municipality-outlines").iterdir())
    count = len(published.places["municipalities"])
    assert [f.name for f in files] == [f"{k:04d}.json" for k in range(count)]
    members: dict[int, list[int]] = {}
    for b, barangay in enumerate(published.barangays):
        members.setdefault(barangay["municipality"], []).append(b)
    for k in (0, count // 2, count - 1):
        outline = json.loads(files[k].read_text(encoding="utf-8"))
        assert [b["barangay"] for b in outline["barangays"]] == members[k]


def test_one_outline_per_region_and_province(published, manifest):
    for level, folder in (("regions", "region-outlines"), ("provinces", "province-outlines")):
        assert manifest[folder.replace("-", "_")] == folder
        areas = published.places[level]
        files = sorted((OUT / folder).iterdir())
        assert [f.name for f in files] == [f"{k:04d}.json" for k in range(len(areas))]
        for area, path in zip(areas, files, strict=True):
            west, south, east, north = json.loads(path.read_text(encoding="utf-8"))["bbox"]
            area_west, area_south, area_east, area_north = area["bbox"]
            # Both rounded to 5 decimals on their own, so they can differ by 2e-5 (about 2 m).
            assert area_west - 2e-5 <= west <= east <= area_east + 2e-5
            assert area_south - 2e-5 <= south <= north <= area_north + 2e-5


def test_borders_have_a_file_per_level(manifest):
    assert manifest["borders"] == {
        "region": "borders/regions.json",
        "province": "borders/provinces.json",
        "municipality": "borders/municipalities.json",
        "barangay": "borders/barangays.json",
    }
    for path in manifest["borders"].values():
        assert load(path)["lines"]


def test_descriptions_are_split_into_parts_under_the_hosts_file_limit(tmp_path, monkeypatch):
    """Parts of DESCRIPTION_PART_LINES lines, listed in the manifest in project order."""
    from ghostwatch_pipeline.publish.format import description_parts

    lines = [f"PROJECT {k}\n" for k in range(250_001)]
    parts = description_parts(lines)
    assert [name for name, _ in parts] == [f"descriptions/{k:04d}.txt" for k in range(3)]
    assert "".join(text for _, text in parts) == "".join(lines)
    assert all(len(text.encode()) < 25 * 2**20 for _, text in parts)
    assert description_parts([]) == [("descriptions/0000.txt", "")]
