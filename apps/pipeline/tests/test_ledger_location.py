"""Where each project is (A1 step 7)."""

import numpy as np
import pytest
import shapely
from ghostwatch_core.ledger.components import build_components
from ghostwatch_core.ledger.location import locate_projects
from ghostwatch_core.ledger.placenames import PlaceNames
from ghostwatch_core.ledger.projects import build_projects
from ghostwatch_core.ledger.raw import connect, open_raw
from ghostwatch_core.ledger.sites import BarangayShapes, place_components
from ghostwatch_pipeline.ledger.reference import read_barangay_shapes
from ghostwatch_pipeline.paths import HF_SNAPSHOT, PLACES, PSGC_DATAFILE
from ghostwatch_pipeline.places.psgc import Psgc, read_psgc

PLACE_LIST = {
    "0300000000": ("Region III (Central Luzon)", "Reg"),
    "0301400000": ("Bulacan", "Prov"),
    "0301410000": ("City of Malolos", "City"),
    "0301410001": ("Atlag", "Bgy"),
    "1100000000": ("Region XI (Davao Region)", "Reg"),
    "1130700000": ("City of Davao", "City"),  # in no province
    "1130700010": ("Baliok", "Bgy"),
}
PSGC = Psgc(
    names={c: n for c, (n, _) in PLACE_LIST.items()},
    levels={c: lvl for c, (_, lvl) in PLACE_LIST.items()},
)
NAMES = PlaceNames.from_psgc(PSGC)
# Land: a barangay in Malolos and one in Davao City. Water elsewhere.
SHAPES = BarangayShapes(
    shapes=np.array([shapely.box(120.0, 14.0, 120.1, 14.1), shapely.box(125.5, 7.0, 125.6, 7.1)]),
    barangay=np.array(["0301410001", "1130700010"], dtype=object),
    town=np.array(["0301410000", "1130700000"], dtype=object),
)


def component(component_id, lat=None, lng=None, province="BULACAN", region="Region III"):
    return {
        "componentId": component_id,
        "description": "Road Widening - Somewhere",
        "infraType": "Roads",
        "typeOfWork": "Road Widening",
        "region": region,
        "province": province,
        "coordinates": None
        if lat is None
        else {
            "latitude": lat,
            "longitude": lng,
            "source": "infra_track",
            "locationVerified": False,
        },
    }


def build(tmp_path, raw_record, write_raw, records):
    con = connect(open_raw(write_raw(tmp_path, records)), "v1")
    build_projects(con)
    build_components(con)
    place_components(con, SHAPES, PSGC, NAMES)
    return con, locate_projects(con)


def located(con, contract_id):
    return con.execute(
        "select regions, provinces, location_method from projects where contract_id = ?",
        [contract_id],
    ).fetchone()


def test_every_place_a_projects_components_are_in(tmp_path, raw_record, write_raw):
    records = [
        # Two components on land, in Bulacan and in Davao City (a city in no province)
        raw_record(
            contractId="A",
            components=[component("C1", 14.05, 120.05), component("C2", 7.05, 125.55)],
            region="Region XII",  # the handling office (top-level region and province)
            province="Cotabato 2nd DEO",  # is never the location
        ),
        # Only in the water, 5 km out: still placed from its coordinates
        raw_record(contractId="B", components=[component("C1", 14.05, 119.95)]),
        # No coordinates: placed from its province label
        raw_record(contractId="C", components=[component("C1")]),
        # No coordinates and no labels: nowhere
        raw_record(contractId="D", components=[component("C1", province=None, region=None)]),
        # No components
        raw_record(contractId="E", components=[]),
    ]
    con, counts = build(tmp_path, raw_record, write_raw, records)
    assert located(con, "A") == (
        ["0300000000", "1100000000"],
        ["0301400000"],  # Davao City is in no province
        "coordinates",
    )
    assert located(con, "B") == (["0300000000"], ["0301400000"], "coordinates")
    assert located(con, "C") == (["0300000000"], ["0301400000"], "labels")
    assert located(con, "D") == ([], [], "none")
    assert located(con, "E") == ([], [], "none")
    assert counts["location_method"] == {"coordinates": 2, "labels": 1, "none": 2}
    assert counts["projects_in_several_regions"] == 1


@pytest.mark.skipif(
    not HF_SNAPSHOT.exists()
    or not (PLACES / "barangays-detail.fgb").exists()
    or not PSGC_DATAFILE.exists(),
    reason="real snapshot, places, or PSGC not available",
)
def test_the_real_snapshot():
    con = connect(open_raw(HF_SNAPSHOT), "check")
    build_projects(con)
    build_components(con)
    psgc = read_psgc(PSGC_DATAFILE)
    names = PlaceNames.from_psgc(psgc)
    place_components(con, read_barangay_shapes(PLACES / "barangays-detail.fgb"), psgc, names)
    counts = locate_projects(con)
    methods = counts["location_method"]
    # Every project with coordinates on land or within 15 km of it; 39 projects whose only
    # coordinates are far offshore count at their labels (ADR 0024).
    assert methods["coordinates"] == 214_708
    assert methods["labels"] == 26_922
    assert methods["none"] >= 6_791  # at least every project with no components
    assert sum(methods.values()) == 248_421
    # Criterion 12: the head-office project 19C00039 is where its components are
    regions, provinces, _ = located(con, "19C00039")
    assert [names.places[c].name for c in regions] == ["Region III (Central Luzon)"]
    assert [names.places[c].name for c in provinces] == ["Pampanga"]
    print(counts)
