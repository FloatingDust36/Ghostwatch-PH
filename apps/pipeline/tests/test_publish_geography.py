"""The map's places, as published from the official places (data/public/vN/ and
data/reference/places/). Run `python -m ghostwatch_pipeline.publish` first."""

import itertools
import json

import pytest
import shapely
from ghostwatch_pipeline.paths import PLACES, PUBLIC, SNAPSHOTS
from ghostwatch_pipeline.places.regions import REGION_LABELS, REGION_ORDER, dpwh_region
from ghostwatch_pipeline.publish import geography

numbered = [p for p in SNAPSHOTS.glob("v*") if p.is_dir() and p.name[1:].isdigit()]
LEDGER = max(numbered, key=lambda p: int(p.name[1:]), default=None)
OUT = PUBLIC / LEDGER.name if LEDGER else None
pytestmark = pytest.mark.skipif(
    OUT is None
    or not (OUT / "manifest.json").exists()
    or not (PLACES / "PROVENANCE.json").exists(),
    reason="needs the official places and the latest snapshot published",
)


def load(name: str):
    return json.loads((OUT / name).read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def places() -> dict:
    return load("places.json")


@pytest.fixture(scope="module")
def barangays() -> list:
    return load("barangays.json")


def test_every_psa_region_gets_its_dpwh_name():
    features = json.loads((PLACES / "barangays.geojson").read_text(encoding="utf-8"))["features"]
    psa = {f["properties"]["region"] for f in features}
    assert len(psa) == 18
    assert {dpwh_region(name) for name in psa} == set(REGION_ORDER)


def test_regions_come_out_north_to_south_with_labels(places):
    assert [r["name"] for r in places["regions"]] == list(REGION_ORDER)
    assert [r["label"] for r in places["regions"]] == [REGION_LABELS[r] for r in REGION_ORDER]
    assert load("manifest.json")["lookups"]["regions"] == list(REGION_ORDER)


def test_every_level_nests(places, barangays):
    regions, provinces, municipalities = (
        places["regions"],
        places["provinces"],
        places["municipalities"],
    )
    counts = (len(regions), len(provinces), len(municipalities), len(barangays))
    assert counts == (18, 88, 1642, 42001)
    levels = ((municipalities, provinces, "province"), (provinces, regions, "region"))
    for children, parents, key in levels:
        for child in children:  # each area's box holds every box under it
            west, south, east, north = parents[child[key]]["bbox"]
            cw, cs, ce, cn = child["bbox"]
            assert west - 1e-5 <= cw <= ce <= east + 1e-5
            assert south - 1e-5 <= cs <= cn <= north + 1e-5
    # A barangay's PSA code starts with its city's or municipality's, except in the City of Manila,
    # whose barangays carry the codes of its 14 districts (PSA's sub-municipalities).
    districts = set()
    for barangay in barangays:
        city = municipalities[barangay["municipality"]]
        if barangay["psgc"] and barangay["psgc"][:7] != city["psgc"][:7]:
            assert barangay["psgc"][:5] == city["psgc"][:5]
            districts.add((city["name"], barangay["psgc"][:7]))
    assert {name for name, _ in districts} == {"City of Manila"}
    assert len(districts) == 14


def segments(lines) -> set:
    """Each line's segments, the same whichever way the line runs."""
    out = set()
    for line in lines:
        for a, b in itertools.pairwise(line):
            out.add((tuple(a), tuple(b)) if tuple(a) <= tuple(b) else (tuple(b), tuple(a)))
    return out


def test_each_level_of_borders_lies_on_the_finer_ones():
    borders = load("manifest.json")["borders"]
    drawn = {level: segments(load(borders[level])["lines"]) for level in geography.LEVELS}
    assert drawn["region"] <= drawn["province"] <= drawn["municipality"] <= drawn["barangay"]
    assert len(drawn["region"]) < len(drawn["province"]) < len(drawn["barangay"])


def shape(outline: dict):
    return shapely.MultiPolygon(
        [shapely.Polygon(polygon[0], polygon[1:]) for polygon in outline["polygons"]]
    )


def test_a_province_outline_is_its_barangays_joined(places, barangays):
    bulacan = next(k for k, p in enumerate(places["provinces"]) if p["name"] == "Bulacan")
    province = shape(load(f"province-outlines/{bulacan:04d}.json"))
    inside = {k for k, m in enumerate(places["municipalities"]) if m["province"] == bulacan}
    outlines = load("barangay-outlines.json")
    joined = shapely.union_all(
        [shape(outlines[b]) for b, x in enumerate(barangays) if x["municipality"] in inside]
    )
    # The same shape, up to the 5-decimal rounding of the published points (about 1 m).
    assert shapely.symmetric_difference(province, joined).area < 1e-6 * province.area


def test_sources_carry_the_dates_the_places_were_downloaded():
    assert [s["retrieved_at"] for s in geography.sources(PLACES)] == ["2026-10-17", "2026-10-17"]
    assert load("manifest.json")["sources"][1:] == geography.sources(PLACES)
