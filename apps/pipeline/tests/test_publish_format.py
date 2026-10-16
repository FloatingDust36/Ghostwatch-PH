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

    assert manifest["counts"]["projects"] == n
    assert manifest["counts"]["mapped"] + manifest["counts"]["unmapped"] == n
    assert all(c["offset"] % 4 == 0 for c in manifest["points"]["columns"])

    points = fmt.read_points(out)
    for name, values in result.snapshot.points.items():
        np.testing.assert_array_equal(points[name], values)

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
