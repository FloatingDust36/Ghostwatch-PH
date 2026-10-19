"""Writing and reading the public data format (docs/public-data.md)."""

import json

import numpy as np
import pytest
from ghostwatch_pipeline.publish import format as fmt


@pytest.mark.parametrize(
    ("category", "group"),
    [
        ("Flood Control and Drainage", "Flood Control and Drainage"),
        ("Buildings and Facilities", "Buildings and Facilities"),
        ("Buildings: Repair", "Buildings and Facilities"),
        ("Roads: Construction - PCCP", "Roads"),
        ("Bridges, Roads", "Bridges"),
        ("Water Provision and Storage", "Water Provision and Storage"),
        ("GAA 2025 SSP", "Other"),
        ("", "Other"),
        (None, "Other"),
    ],
)
def test_category_group(category, group):
    assert fmt.category_group(category) == group


def test_encode_score():
    assert fmt.encode_score(None) == fmt.NOT_SCORED
    assert fmt.encode_score(0.0) == 0
    assert fmt.encode_score(1.0) == fmt.SCORE_SCALE
    assert fmt.encode_score(1.7) == fmt.SCORE_SCALE


def test_written_snapshot_reads_back(result, tmp_path):
    out = tmp_path / "snapshot"
    manifest = fmt.write(result.snapshot, out)
    records = result.snapshot.records
    n = len(records)

    assert manifest["format_version"] == 2
    assert manifest["counts"]["projects"] == n
    assert manifest["counts"]["sites"] == len(result.snapshot.sites["project"])
    assert manifest["counts"]["mapped"] + manifest["counts"]["unmapped"] == n
    pinned = sum(r["location_method"] == "coordinates" for r in records)
    assert manifest["counts"]["mapped"] == pinned

    for table in ("projects", "sites"):
        assert all(c["offset"] % 4 == 0 for c in manifest[table]["columns"])
        read = fmt.read_table(out, table)
        for name, values in getattr(result.snapshot, table).items():
            np.testing.assert_array_equal(read[name], values)

    ids = (out / "ids.txt").read_text(encoding="utf-8").splitlines()
    descriptions = (out / "descriptions.txt").read_text(encoding="utf-8").splitlines()
    assert ids == [r["contract_id"] for r in records]
    assert len(descriptions) == n

    chunks = sorted((out / "details").iterdir())
    assert len(chunks) == -(-n // fmt.CHUNK_SIZE)
    i = n - 1
    last = json.loads(chunks[i // fmt.CHUNK_SIZE].read_text(encoding="utf-8"))
    assert last[i % fmt.CHUNK_SIZE]["contract_id"] == records[i]["contract_id"]


def test_barangay_outlines_line_up_with_barangays(result, tmp_path):
    out = tmp_path / "snapshot"
    manifest = fmt.write(result.snapshot, out)
    assert manifest["barangay_outlines"] == "barangay-outlines.json"
    outlines = json.loads((out / "barangay-outlines.json").read_text(encoding="utf-8"))
    barangays = json.loads((out / "barangays.json").read_text(encoding="utf-8"))
    assert len(outlines) == len(barangays)
    for outline, barangay in zip(outlines, barangays, strict=True):
        west, south, east, north = outline["bbox"]
        lng, lat = barangay["center"]
        assert west <= lng <= east and south <= lat <= north
        ring = outline["polygons"][0][0]
        assert ring[0] == ring[-1]  # closed


def test_one_full_detail_outline_per_town(result, tmp_path):
    out = tmp_path / "snapshot"
    manifest = fmt.write(result.snapshot, out)
    assert manifest["municipality_outlines"] == "municipality-outlines"
    towns = result.snapshot.places["municipalities"]
    files = sorted((out / "municipality-outlines").iterdir())
    assert [f.name for f in files] == [f"{k:04d}.json" for k in range(len(towns))]
    first = json.loads(files[0].read_text(encoding="utf-8"))
    west, south, east, north = first["bbox"]
    lng, lat = towns[0]["center"]
    assert west <= lng <= east and south <= lat <= north


def test_town_outlines_carry_their_barangays_at_full_detail(result, tmp_path):
    out = tmp_path / "snapshot"
    fmt.write(result.snapshot, out)
    barangays = json.loads((out / "barangays.json").read_text(encoding="utf-8"))
    for k, path in enumerate(sorted((out / "municipality-outlines").iterdir())):
        town = json.loads(path.read_text(encoding="utf-8"))
        members = [b for b, barangay in enumerate(barangays) if barangay["municipality"] == k]
        assert [b["barangay"] for b in town["barangays"]] == members
        for entry in town["barangays"]:
            lng, lat = barangays[entry["barangay"]]["center"]
            west, south, east, north = entry["bbox"]
            assert west <= lng <= east and south <= lat <= north


def test_one_outline_per_region_and_province(result, tmp_path):
    out = tmp_path / "snapshot"
    manifest = fmt.write(result.snapshot, out)
    for level, folder in (("regions", "region-outlines"), ("provinces", "province-outlines")):
        assert manifest[folder.replace("-", "_")] == folder
        areas = result.snapshot.places[level]
        files = sorted((out / folder).iterdir())
        assert [f.name for f in files] == [f"{k:04d}.json" for k in range(len(areas))]
        for area, path in zip(areas, files, strict=True):
            west, south, east, north = json.loads(path.read_text(encoding="utf-8"))["bbox"]
            area_west, area_south, area_east, area_north = area["bbox"]
            assert area_west <= west <= east <= area_east
            assert area_south <= south <= north <= area_north


def test_borders_have_a_file_per_level(result, tmp_path):
    out = tmp_path / "snapshot"
    manifest = fmt.write(result.snapshot, out)
    assert manifest["borders"] == {
        "region": "borders/regions.json",
        "province": "borders/provinces.json",
        "municipality": "borders/municipalities.json",
        "barangay": "borders/barangays.json",
    }
    for path in manifest["borders"].values():
        assert isinstance(json.loads((out / path).read_text(encoding="utf-8"))["lines"], list)


def test_sites_out_of_project_order_are_refused(result, tmp_path):
    import dataclasses

    sites = dict(result.snapshot.sites)
    sites["project"] = sites["project"][::-1].copy()
    with pytest.raises(ValueError, match="ordered by project"):
        fmt.write(dataclasses.replace(result.snapshot, sites=sites), tmp_path / "snapshot")


def test_regions_carry_readable_labels(result):
    labels = [r["label"] for r in result.snapshot.places["regions"]]
    assert labels == ["National Capital Region (NCR)", "Central Luzon (Region III)"]


def test_places_include_the_country_outline(result):
    country = result.snapshot.places["country"]
    west, south, east, north = country["bbox"]
    for barangay in result.snapshot.barangays:
        lng, lat = barangay["center"]
        assert west <= lng <= east and south <= lat <= north


def test_outline_keeps_holes_and_parts():
    import shapely

    donut = shapely.box(0, 0, 10, 10).difference(shapely.box(4, 4, 6, 6))
    two = shapely.MultiPolygon([shapely.box(0, 0, 1, 1), shapely.box(2, 2, 3, 3)])
    assert len(fmt.outline(donut)["polygons"][0]) == 2  # outer ring + hole
    assert len(fmt.outline(two)["polygons"]) == 2
    assert fmt.outline(two)["bbox"] == [0, 0, 3, 3]


def test_refuses_to_replace_a_folder_that_is_not_a_snapshot(result, tmp_path):
    (tmp_path / "keep.txt").write_text("not a snapshot")
    with pytest.raises(FileExistsError):
        fmt.write(result.snapshot, tmp_path)
    assert (tmp_path / "keep.txt").exists()
