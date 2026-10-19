"""Sites: grouping components, and placing the ones with a map point (A1 step 5)."""

import numpy as np
import pytest
import shapely
from ghostwatch_pipeline.ledger.components import build_components, philippine_bounds
from ghostwatch_pipeline.ledger.projects import build_projects
from ghostwatch_pipeline.ledger.raw import connect, open_raw
from ghostwatch_pipeline.ledger.sites import BarangayShapes, build_sites, facility, group
from ghostwatch_pipeline.paths import HF_SNAPSHOT, PLACES, PSGC_DATAFILE
from ghostwatch_pipeline.places.psgc import Psgc, read_psgc

BOUNDS = (116.65, 4.35, 126.85, 21.35)


def test_the_facility_is_the_description_after_its_type_of_work():
    assert facility(
        "Road Widening", "Road Widening - Bato-Bontoc Rd - K1117 + 879 - K1120+000"
    ) == facility(
        "Construction of Drainage Structure along Road",
        "Construction of Drainage Structure along Road - Bato-Bontoc Rd - K1117 + 879 - K1120+000",
    )
    assert facility("Other", "A description that doesn't start with its type") == (
        "a description that doesn t start with its type"
    )


def test_same_facility_and_close_is_one_site():
    road = "bato bontoc rd k1117 879 k1120 000"
    # 25IG0065: three works on one stretch, points up to about 850 m apart
    assert group(
        [(1, road, 10.3359, 124.8871), (2, road, 10.3364, 124.8934), (3, road, 10.3365, 124.8947)]
    ) == [1, 1, 1]


def test_different_facilities_are_different_sites_even_at_one_point():
    # 19PK0079: a DPWH building and two schools entered with the same rough point
    point = (17.4985167, 121.1631944)
    assert group(
        [
            (1, "dpwh field office balbalan kalinga", *point),
            (2, "talalang elementary school balbalan kalinga", *point),
            (3, "pantikian elementary school balbalan kalinga", *point),
        ]
    ) == [1, 2, 3]


def test_the_same_facility_far_apart_is_two_sites():
    assert group([(1, "school", 14.0, 121.0), (2, "school", 14.1, 121.0)]) == [1, 2]  # 11 km


def test_without_points_the_same_facility_is_one_site():
    assert group(
        [(1, "school", None, None), (2, "school", None, None), (3, "clinic", None, None)]
    ) == [1, 1, 2]


# Two barangays side by side in one town, and a strip of land with no barangay code.
SHAPES = BarangayShapes(
    shapes=np.array(
        [
            shapely.box(120.0, 14.0, 120.1, 14.1),
            shapely.box(120.1, 14.0, 120.2, 14.1),
            shapely.box(120.2, 14.0, 120.3, 14.1),
        ]
    ),
    barangay=np.array(["0301401001", "0301401002", ""], dtype=object),
    town=np.array(["0301401000", "0301401000", "0301401000"], dtype=object),
)
PSGC = Psgc(
    names={"0300000000": "Region III", "0301400000": "Bulacan", "0301401000": "Malolos"},
    levels={"0300000000": "Reg", "0301400000": "Prov", "0301401000": "City"},
)


def test_points_in_a_shape_and_near_one():
    found, distance = SHAPES.place(
        np.array([120.05, 120.15, 119.99]), np.array([14.05, 14.05, 14.05])
    )
    assert list(found) == [0, 1, 0]
    assert distance[0] == distance[1] == 0
    assert 1000 < distance[2] < 1200  # 0.01° of longitude west of the first, at 14° N


def component(component_id, lat=None, lng=None, description="Road Widening - Bato-Bontoc Rd"):
    return {
        "componentId": component_id,
        "description": description,
        "infraType": "Roads",
        "typeOfWork": "Road Widening",
        "region": "Region III",
        "province": "BULACAN",
        "coordinates": None
        if lat is None
        else {
            "latitude": lat,
            "longitude": lng,
            "source": "infra_track",
            "locationVerified": False,
        },
    }


def test_sites_are_built_placed_and_given_to_their_components(tmp_path, raw_record, write_raw):
    record = raw_record(
        contractId="A",
        components=[
            component("C1", 14.05, 120.05),
            component("C2", 14.0501, 120.0502),  # same stretch, a few metres away: same site
            component(
                "C3", 14.05, 120.25, description="Road Widening - Another Rd"
            ),  # no barangay code
            component("C4", description="Road Widening - Unmapped Rd"),
        ],
    )
    con = connect(open_raw(write_raw(tmp_path, [record])), "v1")
    build_projects(con)
    build_components(con, BOUNDS)
    counts = build_sites(con, SHAPES, PSGC)
    assert con.execute("select position, site from components order by position").fetchall() == [
        (1, 1),
        (2, 1),
        (3, 2),
        (4, 3),
    ]
    sites = con.execute(
        "select site, psgc_barangay, psgc_municipality, psgc_province, psgc_region, placed_level, "
        "placed_by, nearest_m, province_label, snapshot_id from sites order by site"
    ).fetchall()
    assert sites == [
        (
            1,
            "0301401001",
            "0301401000",
            "0301400000",
            "0300000000",
            "barangay",
            "point",
            None,
            "BULACAN",
            "v1",
        ),
        (
            2,
            None,
            "0301401000",
            "0301400000",
            "0300000000",
            "municipality",
            "point",
            None,
            "BULACAN",
            "v1",
        ),
        (
            3,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            "BULACAN",
            "v1",
        ),  # placed from text in step 6
    ]
    assert counts["sites"] == 3
    assert counts["with_map_point"] == 2
    assert counts["town_only"] == 1


@pytest.mark.skipif(
    not HF_SNAPSHOT.exists()
    or not (PLACES / "barangays-detail.fgb").exists()
    or not PSGC_DATAFILE.exists(),
    reason="real snapshot, places, or PSGC not available",
)
def test_the_real_snapshot():
    con = connect(open_raw(HF_SNAPSHOT), "check")
    build_projects(con)
    build_components(con, philippine_bounds())
    counts = build_sites(
        con, BarangayShapes.read(PLACES / "barangays-detail.fgb"), read_psgc(PSGC_DATAFILE)
    )
    assert counts["in_a_barangay_share"] >= 0.99  # criterion 9

    def sites_of(contract_id):
        return [
            s
            for (s,) in con.execute(
                "select site from components where contract_id = ? order by position", [contract_id]
            ).fetchall()
        ]

    assert set(sites_of("24BK0037")) == {1}  # road and slope protection, 4 m apart
    assert set(sites_of("25IG0065")) == {1}  # three works on one stretch, up to ~850 m apart
    assert sites_of("19PK0079")[:6] == [1, 2, 3, 4, 5, 6]  # different facilities, shared points
    assert len(set(sites_of("24MC0100"))) == 12
