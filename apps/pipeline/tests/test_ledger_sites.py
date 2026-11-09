"""Where each component is (A1 step 5; ADR 0020, ADR 0021), checked on the real ledger.

No real example, so untested (A1 plan, step 11): a label naming no official place (every real
label names one, test_ledger_placenames), and a component with only a region label."""

import numpy as np
import pytest
from ghostwatch_core.ledger.components import build_components
from ghostwatch_core.ledger.projects import build_projects
from ghostwatch_core.ledger.raw import connect
from ghostwatch_core.ledger.sites import place_components

LOCATION = (
    "psgc_barangay, psgc_municipality, psgc_province, psgc_region, placed_level, placed_by, water_m"
)


def placed(con, contract_id, position):
    return con.execute(
        f"select {LOCATION} from components where contract_id = ? and position = ?",
        [contract_id, position],
    ).fetchone()


def test_points_in_a_shape_and_near_one(reference):
    # 24MC0100's first component, in Cotabato; 15DN0141's, in Laguna de Bay 5.9 km from shore.
    found, distance = reference.shapes.place(
        np.array([124.998024, 121.16215]), np.array([7.2546019, 14.393657])
    )
    assert reference.shapes.barangay[found[0]] == "1204708001"
    assert distance[0] == 0
    assert reference.shapes.barangay[found[1]] == "0405804015"
    assert 5_800 < distance[1] < 5_900


@pytest.mark.parametrize(
    ("contract_id", "position", "where"),
    [
        # Coordinates in a barangay
        ("24MC0100", 1, ("1204708001", "1204708000", "1204700000", "1200000000", "barangay",
                         "coordinates", None)),
        # Coordinates on land with no barangay code: the city it is in
        ("15OD0121", 1, (None, "1380100000", None, "1300000000", "municipality", "coordinates",
                         None)),
        # No coordinates: the province its label names
        ("15AD0157", 1, (None, None, "0102900000", "0100000000", "province", "labels", None)),
        # A label naming a city (CITY OF ISABELA)
        ("16J00108", 1, (None, "0990101000", None, "0900000000", "municipality", "labels", None)),
        # A label naming a divided province (MAGUINDANAO): their shared region
        ("15M00090", 1, (None, None, None, "1900000000", "region", "labels", None)),
        # Nothing at all
        ("15BD0114", 17, (None, None, None, None, None, None, None)),
    ],
)  # fmt: skip
def test_each_component_is_placed_from_its_own_fields(ledger, contract_id, position, where):
    con, _ = ledger
    assert placed(con, contract_id, position) == where


def test_the_same_spot_twice_is_two_sites(ledger):
    con, _ = ledger
    # 17AD0126's two components: the same text and the same coordinates.
    assert placed(con, "17AD0126", 1) == placed(con, "17AD0126", 2)
    assert con.execute(
        "select count(*) from components where contract_id = '17AD0126'"
    ).fetchone() == (2,)


def test_in_the_water_near_a_barangay_it_is_that_barangays(ledger):
    con, _ = ledger
    *where, water = placed(con, "15DN0141", 1)
    assert where == ["0405804015", "0405804000", "0405800000", "0400000000", "barangay",
                     "municipal_waters"]  # fmt: skip
    assert water == 5_855


def test_far_offshore_it_is_where_its_labels_say(ledger):
    con, _ = ledger
    # ADR 0024: its own labels (Camarines Norte), never the nearest barangay; keeps its distance.
    *where, water = placed(con, "22FC0015", 1)
    assert where == [None, None, "0501600000", "0500000000", "province", "labels"]
    assert 275_000 < water < 285_000


def test_counts(ledger):
    con, report = ledger
    counts = report["placed"]
    # Criteria 7, 9, 10
    assert counts["components"] == 284_202
    assert counts["with_coordinates"] == 251_683
    assert counts["in_a_barangay_shape"] == 249_410
    assert counts["in_a_barangay_shape_share"] >= 0.99
    assert counts["placed_by"] == {
        "coordinates": 249_410,
        "municipal_waters": 2_209,
        "labels": 32_505 + 64,  # no coordinates, and far offshore
        "nowhere": 14,
    }
    hilongos = con.execute(
        "select count(*) from components where contract_id = '24I00011'"
    ).fetchone()[0]
    assert hilongos == 3  # a road, its slope protection, and its drainage: three sites
    assert con.execute("select distinct snapshot_id from components").fetchall() == [("test",)]


def test_descriptions_never_change_where_a_component_is(raw, reference, ledger):
    # Criterion 11: the same real components, placed again with their descriptions blanked, then
    # with a description naming another place, land where they did.
    con, _ = ledger
    sample = "('24MC0100', '17AD0126', '15OD0121', '15DN0141', '22FC0015', '15AD0157', '16J00108', '15M00090', '15BD0114')"
    expected = con.execute(
        f"select contract_id, position, {LOCATION} from components "
        f"where contract_id in {sample} order by 1, 2"
    ).fetchall()
    for description in (None, "Construction - BRGY. ELSEWHERE, CEBU CITY"):
        other = connect(raw, "test")
        build_projects(other)
        build_components(other)
        other.execute(f"delete from components where contract_id not in {sample}")
        other.execute("update components set description = ?", [description])
        place_components(other, reference.shapes, reference.psgc, reference.names)
        again = other.execute(
            f"select contract_id, position, {LOCATION} from components order by 1, 2"
        ).fetchall()
        assert again == expected
