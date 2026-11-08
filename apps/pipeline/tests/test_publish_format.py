"""Writing and reading the public data format (docs/public-data.md), on real data: the official
places and the first 520 projects (two detail chunks) of the latest ledger snapshot."""

import dataclasses
import json

import duckdb
import numpy as np
import pytest
import shapely
from ghostwatch_pipeline.paths import PLACES, SNAPSHOTS
from ghostwatch_pipeline.publish import format as fmt
from ghostwatch_pipeline.publish import geography

numbered = [p for p in SNAPSHOTS.glob("v*") if p.is_dir() and p.name[1:].isdigit()]
LEDGER = max(numbered, key=lambda p: int(p.name[1:]), default=None)
pytestmark = pytest.mark.skipif(
    LEDGER is None or not (PLACES / "barangays.geojson").exists(),
    reason="needs a ledger snapshot and the official places",
)
COUNT = 520


def table(name: str) -> str:
    return f"'{(LEDGER / f'{name}.parquet').as_posix()}'"


@pytest.fixture(scope="module")
def snapshot(map_places) -> fmt.Snapshot:
    con = duckdb.connect()
    projects = con.execute(
        f"select contract_id, description, category, award_amount from {table('projects')} "
        f"order by contract_id limit {COUNT}"
    ).fetchall()
    index = {row[0]: i for i, row in enumerate(projects)}
    sites = con.execute(
        f"select contract_id, longitude, latitude from {table('components')} "
        f"where contract_id in (select unnest(?)) order by contract_id, position",
        [list(index)],
    ).fetchall()
    nan = np.float32(np.nan)
    return fmt.Snapshot(
        kind="real",
        snapshot_id=LEDGER.name,
        generated_at="2026-11-08T00:00:00Z",
        sources=geography.sources(PLACES),
        projects={
            "award": np.array([nan if r[3] is None else float(r[3]) for r in projects], np.float32),
            "signals": np.zeros(COUNT, np.uint16),
            "score": np.full(COUNT, fmt.NOT_SCORED, np.uint8),
            "band": np.full(COUNT, fmt.NOT_SCORED, np.uint8),
            "category_group": np.array(
                [fmt.CATEGORY_GROUPS.index(fmt.category_group(r[2])) for r in projects], np.uint8
            ),
        },
        sites={
            "lng": np.array([nan if s[1] is None else s[1] for s in sites], np.float32),
            "lat": np.array([nan if s[2] is None else s[2] for s in sites], np.float32),
            "project": np.array([index[s[0]] for s in sites], np.uint32),
            "barangay": np.full(len(sites), fmt.NO_BARANGAY, np.uint16),
            "municipality": np.full(len(sites), fmt.NO_MUNICIPALITY, np.uint16),
            "province": np.full(len(sites), fmt.NO_PROVINCE, np.uint8),
            "region": np.full(len(sites), fmt.NO_REGION, np.uint8),
        },
        records=[{"contract_id": r[0], "description": r[1]} for r in projects],
        **map_places,
    )


@pytest.fixture(scope="module")
def written(snapshot, tmp_path_factory):
    out = tmp_path_factory.mktemp("public") / "snapshot"
    return out, fmt.write(snapshot, out)


def test_category_groups_of_every_real_category():
    rows = duckdb.sql(f"select category, count(*) from {table('projects')} group by 1").fetchall()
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


def test_written_snapshot_reads_back(snapshot, written):
    out, manifest = written
    assert manifest["format_version"] == fmt.FORMAT_VERSION
    assert manifest["counts"]["projects"] == COUNT
    assert manifest["counts"]["sites"] == len(snapshot.sites["project"])
    pinned = len(np.unique(snapshot.sites["project"][~np.isnan(snapshot.sites["lng"])]))
    assert manifest["counts"]["mapped"] == pinned
    assert manifest["counts"]["unmapped"] == COUNT - pinned

    for name in ("projects", "sites"):
        assert all(c["offset"] % 4 == 0 for c in manifest[name]["columns"])
        read = fmt.read_table(out, name)
        for column, values in getattr(snapshot, name).items():
            np.testing.assert_array_equal(read[column], values)

    ids = (out / "ids.txt").read_text(encoding="utf-8").splitlines()
    assert ids == [r["contract_id"] for r in snapshot.records]
    descriptions = (out / "descriptions.txt").read_text(encoding="utf-8").splitlines()
    assert len(descriptions) == COUNT
    assert all("\n" not in d for d in descriptions)

    chunks = sorted((out / "details").iterdir())
    assert len(chunks) == 2
    last = json.loads(chunks[1].read_text(encoding="utf-8"))
    assert last[-1]["contract_id"] == snapshot.records[-1]["contract_id"]


def test_barangay_outlines_line_up_with_barangays(written):
    out, manifest = written
    assert manifest["barangay_outlines"] == "barangay-outlines.json"
    outlines = json.loads((out / "barangay-outlines.json").read_text(encoding="utf-8"))
    barangays = json.loads((out / "barangays.json").read_text(encoding="utf-8"))
    assert len(outlines) == len(barangays) == 42_001
    for outline, barangay in zip(outlines, barangays, strict=True):
        west, south, east, north = outline["bbox"]
        lng, lat = barangay["center"]
        assert west <= lng <= east and south <= lat <= north
        assert all(ring[0] == ring[-1] for polygon in outline["polygons"] for ring in polygon)


def test_one_full_detail_outline_per_municipality(snapshot, written):
    out, manifest = written
    assert manifest["municipality_outlines"] == "municipality-outlines"
    municipalities = snapshot.places["municipalities"]
    files = sorted((out / "municipality-outlines").iterdir())
    assert [f.name for f in files] == [f"{k:04d}.json" for k in range(len(municipalities))]


def test_one_outline_per_region_and_province(snapshot, written):
    out, manifest = written
    for level, folder in (("regions", "region-outlines"), ("provinces", "province-outlines")):
        assert manifest[folder.replace("-", "_")] == folder
        areas = snapshot.places[level]
        files = sorted((out / folder).iterdir())
        assert [f.name for f in files] == [f"{k:04d}.json" for k in range(len(areas))]
        for area, path in zip(areas, files, strict=True):
            west, south, east, north = json.loads(path.read_text(encoding="utf-8"))["bbox"]
            area_west, area_south, area_east, area_north = area["bbox"]
            # Both rounded to 5 decimals on their own, so they can differ by 2e-5 (about 2 m).
            assert area_west - 2e-5 <= west <= east <= area_east + 2e-5
            assert area_south - 2e-5 <= south <= north <= area_north + 2e-5


def test_borders_have_a_file_per_level(written):
    out, manifest = written
    assert manifest["borders"] == {
        "region": "borders/regions.json",
        "province": "borders/provinces.json",
        "municipality": "borders/municipalities.json",
        "barangay": "borders/barangays.json",
    }
    for path in manifest["borders"].values():
        assert json.loads((out / path).read_text(encoding="utf-8"))["lines"]


def test_sites_out_of_project_order_are_refused(snapshot, tmp_path):
    sites = dict(snapshot.sites)
    sites["project"] = sites["project"][::-1].copy()
    with pytest.raises(ValueError, match="ordered by project"):
        fmt.write(dataclasses.replace(snapshot, sites=sites), tmp_path / "snapshot")


def test_outline_keeps_holes_and_parts(geo):
    holed = next(s for s in geo.shapes if any(p.interiors for p in shapely.get_parts(s)))
    parts = next(s for s in geo.shapes if shapely.get_num_geometries(s) > 1)
    outline = fmt.outline(holed)
    assert any(len(polygon) > 1 for polygon in outline["polygons"])  # outer ring and holes
    assert len(fmt.outline(parts)["polygons"]) == shapely.get_num_geometries(parts)
    assert fmt.outline(parts)["bbox"] == [round(v, 5) for v in parts.bounds]


def test_refuses_to_replace_a_folder_that_is_not_a_snapshot(snapshot, tmp_path):
    (tmp_path / "keep.txt").write_text("not a snapshot")
    with pytest.raises(FileExistsError):
        fmt.write(snapshot, tmp_path)
    assert (tmp_path / "keep.txt").exists()
