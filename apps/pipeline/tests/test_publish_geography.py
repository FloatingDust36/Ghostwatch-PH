"""The map's places, built from the real official places (data/reference/places/)."""

import itertools
import json

import numpy as np
import pytest
import shapely
from ghostwatch_pipeline.paths import PLACES
from ghostwatch_pipeline.places.regions import REGION_LABELS, REGION_ORDER, dpwh_region
from ghostwatch_pipeline.publish import geography

pytestmark = pytest.mark.skipif(
    not (PLACES / "barangays.geojson").exists(), reason="official places not built"
)


def test_every_psa_region_gets_its_dpwh_name():
    features = json.loads((PLACES / "barangays.geojson").read_text(encoding="utf-8"))["features"]
    psa = {f["properties"]["region"] for f in features}
    assert len(psa) == 18
    assert {dpwh_region(name) for name in psa} == set(REGION_ORDER)


def test_regions_come_out_north_to_south_with_labels(geo):
    assert [r.name for r in geo.regions] == list(REGION_ORDER)
    assert all(REGION_LABELS[r.name] for r in geo.regions)


def test_every_level_nests(geo):
    assert (len(geo.regions), len(geo.provinces), len(geo.towns), len(geo.barangays)) == (
        18,
        88,
        1642,
        42001,
    )
    assert all(0 <= p.parent < len(geo.regions) for p in geo.provinces)
    assert all(0 <= t.parent < len(geo.provinces) for t in geo.towns)
    assert all(0 <= b.parent < len(geo.towns) for b in geo.barangays)
    # Each area's box holds every box under it.
    for children, parents in ((geo.barangays, geo.towns), (geo.towns, geo.provinces),
                              (geo.provinces, geo.regions)):  # fmt: skip
        for child in children:
            west, south, east, north = parents[child.parent].bbox
            cw, cs, ce, cn = child.bbox
            assert west - 1e-5 <= cw <= ce <= east + 1e-5
            assert south - 1e-5 <= cs <= cn <= north + 1e-5


def segments(lines) -> set:
    """Each line's segments, the same whichever way the line runs."""
    out = set()
    for line in lines:
        for a, b in itertools.pairwise(line):
            out.add((tuple(a), tuple(b)) if tuple(a) <= tuple(b) else (tuple(b), tuple(a)))
    return out


def test_each_level_of_borders_lies_on_the_finer_ones(geo):
    borders = geo.borders()
    drawn = {level: segments(borders[level]) for level in geography.LEVELS}
    assert drawn["region"] <= drawn["province"] <= drawn["municipality"] <= drawn["barangay"]
    assert len(drawn["region"]) < len(drawn["province"]) < len(drawn["barangay"])


def test_a_province_outline_is_its_barangays_joined(geo):
    shapes = geo.area_shapes("province")
    assert all(s is not None for s in shapes)
    unit = geo.unit_of("province")
    bulacan = next(k for k, p in enumerate(geo.provinces) if p.name == "Bulacan")
    members = [geo.shapes[b] for b in np.flatnonzero(unit == bulacan)]
    assert abs(shapes[bulacan].area - sum(s.area for s in members)) < 1e-9 * len(members)
    assert shapely.box(*geo.provinces[bulacan].bbox).buffer(1e-5).contains(shapes[bulacan])


def test_map_places_line_up(geo, map_places):
    places = map_places["places"]
    assert map_places["regions"] == list(REGION_ORDER)
    assert [r["label"] for r in places["regions"]][:3] == [
        "National Capital Region (NCR)",
        "Cordillera Administrative Region (CAR)",
        "Ilocos Region (Region I)",
    ]
    assert len(places["provinces"]) == len(map_places["province_outlines"]) == 88
    assert len(places["municipalities"]) == len(map_places["municipality_outlines"]) == 1642
    assert len(map_places["barangays"]) == len(map_places["barangay_outlines"]) == 42001
    assert set(map_places["borders"]) == set(geography.LEVELS)
    west, south, east, north = places["country"]["bbox"]
    for barangay in map_places["barangays"]:
        lng, lat = barangay["center"]
        assert west <= lng <= east and south <= lat <= north


def test_municipality_outlines_carry_their_barangays(map_places):
    barangays = map_places["barangays"]
    members: dict[int, list[int]] = {}
    for b, barangay in enumerate(barangays):
        members.setdefault(barangay["municipality"], []).append(b)
    for k, outline in enumerate(map_places["municipality_outlines"]):
        assert outline is not None
        assert [b["barangay"] for b in outline["barangays"]] == members[k]


def test_sources_carry_the_dates_the_places_were_downloaded():
    assert [s["retrieved_at"] for s in geography.sources(PLACES)] == ["2026-10-17", "2026-10-17"]
