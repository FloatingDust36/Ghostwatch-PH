"""Where each component is (A1 step 5; ADR 0020, ADR 0021)."""

import numpy as np
import pytest
import shapely
from ghostwatch_core.ledger.components import build_components
from ghostwatch_core.ledger.placenames import PlaceNames
from ghostwatch_core.ledger.projects import build_projects
from ghostwatch_core.ledger.raw import connect, open_raw
from ghostwatch_core.ledger.sites import BarangayShapes, place_components
from ghostwatch_pipeline.ledger.reference import read_barangay_shapes
from ghostwatch_pipeline.paths import HF_SNAPSHOT, PLACES, PSGC_DATAFILE
from ghostwatch_pipeline.places.psgc import Psgc, read_psgc

# Two barangays side by side in Malolos, and a strip of land with no barangay code, all on land
# between 120.0° and 120.3° E. West of 120.0° is water.
SHAPES = BarangayShapes(
    shapes=np.array(
        [
            shapely.box(120.0, 14.0, 120.1, 14.1),
            shapely.box(120.1, 14.0, 120.2, 14.1),
            shapely.box(120.2, 14.0, 120.3, 14.1),
        ]
    ),
    barangay=np.array(["0301410001", "0301410002", ""], dtype=object),
    town=np.array(["0301410000", "0301410000", "0301410000"], dtype=object),
)
PSGC = Psgc(
    names={
        "0300000000": "Region III (Central Luzon)",
        "0301400000": "Bulacan",
        "0301410000": "City of Malolos",
    },
    levels={"0300000000": "Reg", "0301400000": "Prov", "0301410000": "City"},
)
NAMES = PlaceNames.from_psgc(PSGC)
MALOLOS = ("0301410000", "0301400000", "0300000000")


def test_points_in_a_shape_and_near_one():
    found, distance = SHAPES.place(
        np.array([120.05, 120.15, 119.99]), np.array([14.05, 14.05, 14.05])
    )
    assert list(found) == [0, 1, 0]
    assert distance[0] == distance[1] == 0
    assert 1000 < distance[2] < 1200  # 0.01° of longitude west of the first, at 14° N


def component(component_id, lat=None, lng=None, description="Road Widening - Bato-Bontoc Rd", **f):
    return {
        "componentId": component_id,
        "description": description,
        "infraType": "Roads",
        "typeOfWork": "Road Widening",
        "region": f.get("region", "Region III"),
        "province": f.get("province", "BULACAN"),
        "coordinates": None
        if lat is None
        else {
            "latitude": lat,
            "longitude": lng,
            "source": "infra_track",
            "locationVerified": False,
        },
    }


COMPONENTS = [
    component("C1", 14.05, 120.05),  # on land, in a barangay
    component("C2", 14.05, 120.05),  # the same text and the same spot: still its own site
    component("C3", 14.05, 120.25),  # land with no barangay code
    component("C4", 14.05, 119.95),  # in the water, about 5 km out
    component("C5", 14.05, 119.5),  # in the water, about 54 km out
    component("C6"),  # no coordinates: the province its label names
    component("C7", province=None),  # no coordinates, only a region label
    component("C8", province=None, region=None),  # nothing at all
    component("C9", province="NOWHERE PROVINCE", region=None),  # a label naming no official place
]


def build(tmp_path, raw_record, write_raw, components):
    record = raw_record(contractId="A", components=components)
    con = connect(open_raw(write_raw(tmp_path, [record])), "v1")
    build_projects(con)
    build_components(con)
    return con, place_components(con, SHAPES, PSGC, NAMES)


LOCATION = (
    "position, psgc_barangay, psgc_municipality, psgc_province, psgc_region, placed_level, "
    "placed_by, water_m"
)


def test_each_component_is_placed_from_its_own_fields(tmp_path, raw_record, write_raw):
    con, counts = build(tmp_path, raw_record, write_raw, COMPONENTS)
    placed = con.execute(f"select {LOCATION} from components order by position").fetchall()
    assert placed[:3] == [
        (1, "0301410001", *MALOLOS, "barangay", "coordinates", None),
        (2, "0301410001", *MALOLOS, "barangay", "coordinates", None),
        (3, None, *MALOLOS, "municipality", "coordinates", None),
    ]
    water, offshore = placed[3], placed[4]
    assert water[1:7] == ("0301410001", *MALOLOS, "barangay", "municipal_waters")
    assert 5_000 < water[7] < 6_000
    # Far offshore (ADR 0024): its own labels, never the nearest barangay; keeps its distance
    assert offshore[1:7] == (None, None, "0301400000", "0300000000", "province", "labels")
    assert 50_000 < offshore[7] < 60_000
    assert placed[5:] == [
        (6, None, None, "0301400000", "0300000000", "province", "labels", None),
        (7, None, None, None, "0300000000", "region", "labels", None),
        (8, None, None, None, None, None, None, None),
        (9, None, None, None, None, None, None, None),
    ]
    assert counts["components"] == 9
    assert counts["with_coordinates"] == 5
    assert counts["in_a_barangay_shape"] == 3
    assert counts["placed_by"] == {
        "coordinates": 3,
        "municipal_waters": 1,
        "labels": 3,
        "nowhere": 2,
    }
    provenance = con.execute("select distinct snapshot_id from components").fetchall()
    assert provenance == [("v1",)]


def test_descriptions_never_change_where_a_component_is(tmp_path, raw_record, write_raw):
    blank = [{**c, "description": None} for c in COMPONENTS]
    other = [{**c, "description": "Construction - BRGY. ELSEWHERE, CEBU CITY"} for c in COMPONENTS]
    results = []
    for k, components in enumerate((COMPONENTS, blank, other)):
        con, _ = build(tmp_path / str(k), raw_record, write_raw, components)
        results.append(con.execute(f"select {LOCATION} from components order by 1").fetchall())
    assert results[0] == results[1] == results[2]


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
    counts = place_components(
        con, read_barangay_shapes(PLACES / "barangays-detail.fgb"), psgc, PlaceNames.from_psgc(psgc)
    )
    # Criteria 7, 9, 10
    assert counts["components"] == 284_202
    assert counts["with_coordinates"] == 251_683
    assert counts["in_a_barangay_shape"] == 249_410
    assert counts["in_a_barangay_shape_share"] >= 0.99
    assert counts["placed_by"]["municipal_waters"] == 2_209
    assert "nearest_offshore" not in counts["placed_by"]
    assert counts["placed_by"]["labels"] == 32_505 + 64  # no coordinates, and far offshore
    assert counts["placed_by"]["nowhere"] == 14
    far = con.execute(
        "select psgc_province, psgc_region, placed_by, water_m from components "
        "where contract_id = '22FC0015'"
    ).fetchone()
    assert far[:3] == ("0501600000", "0500000000", "labels")  # Camarines Norte, Region V
    assert 275_000 < far[3] < 285_000
    hilongos = con.execute(
        "select count(*) from components where contract_id = '24I00011'"
    ).fetchone()[0]
    assert hilongos == 3  # a road, its slope protection, and its drainage: three sites
    far = con.execute(
        "select max(water_m) from components where contract_id = '22FC0015'"
    ).fetchone()[0]
    assert 275_000 < far < 285_000
