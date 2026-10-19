"""The bidders and components tables (A1 step 3)."""

import pytest
from ghostwatch_pipeline.ledger.bidders import build_bidders
from ghostwatch_pipeline.ledger.components import build_components, philippine_bounds
from ghostwatch_pipeline.ledger.projects import build_projects
from ghostwatch_pipeline.ledger.raw import connect, open_raw
from ghostwatch_pipeline.paths import HF_SNAPSHOT, PLACES

BOUNDS = (116.65, 4.35, 126.85, 21.35)  # roughly the country, widened: tests don't read the places


def component(component_id, lat=None, lng=None, **fields):
    return {
        "componentId": component_id,
        "description": fields.get("description", "Construction of Road - Somewhere"),
        "infraType": "Roads",
        "typeOfWork": fields.get("typeOfWork", "Construction of Road"),
        "region": fields.get("region", "Region III"),
        "province": fields.get("province", "BULACAN"),
        "coordinates": None
        if lat is None
        else {
            "latitude": lat,
            "longitude": lng,
            "source": "infra_track",
            "locationVerified": False,
        },
    }


def bidder(name, pcab="12345", winner=False):
    return {"name": name, "pcabId": pcab, "participation": 100.0, "isWinner": winner}


def rows(con, table):
    cursor = con.execute(f"select * from {table} order by contract_id, position")
    names = [d[0] for d in cursor.description]
    return [dict(zip(names, row, strict=True)) for row in cursor.fetchall()]


def test_one_row_per_bidder_with_empty_pcab_ids_as_missing(tmp_path, raw_record, write_raw):
    record = raw_record(
        contractId="A",
        bidders=[bidder("WINNER CORP", winner=True), bidder("OTHER CORP", pcab="  ")],
    )
    con = connect(open_raw(write_raw(tmp_path, [record, raw_record(contractId="B")])), "v1")
    counts = build_bidders(con)
    listed = rows(con, "bidders")
    assert [(b["position"], b["bidder_name"], b["pcab_id"], b["is_winner"]) for b in listed] == [
        (1, "WINNER CORP", "12345", True),
        (2, "OTHER CORP", None, False),
    ]
    assert counts == {"bidders": 2, "pcab_id_share": 0.5, "projects_without_winner": 0}


def test_one_row_per_component_with_far_points_dropped(tmp_path, raw_record, write_raw):
    record = raw_record(
        contractId="24MC0100",
        components=[
            component("C1", 14.84, 120.81),
            component("C2"),  # no map point
            component("C3", 35.68, 139.76),  # Tokyo: not in the Philippines
            component("C4", 21.118, 121.947, region="Region II", province="BATANES"),  # Y'Ami
        ],
    )
    con = connect(open_raw(write_raw(tmp_path, [record])), "v1")
    counts = build_components(con, BOUNDS)
    listed = rows(con, "components")
    assert [(c["component_id"], c["position"]) for c in listed] == [
        ("C1", 1),
        ("C2", 2),
        ("C3", 3),
        ("C4", 4),
    ]
    assert [(c["latitude"], c["longitude"]) for c in listed] == [
        (14.84, 120.81),
        (None, None),
        (None, None),
        (21.118, 121.947),
    ]
    assert listed[3]["province"] == "BATANES"  # labels as written
    assert counts == {
        "components": 4,
        "with_map_point": 2,
        "points_outside_philippines": 1,
        "unlabelled": 0,
    }


def test_projects_with_no_bidders_or_components_have_no_rows(tmp_path, raw_record, write_raw):
    con = connect(open_raw(write_raw(tmp_path, [raw_record()])), "v1")
    build_bidders(con)
    build_components(con, BOUNDS)
    assert rows(con, "bidders") == []
    assert rows(con, "components") == []


@pytest.mark.skipif(not (PLACES / "country.geojson").exists(), reason="official places not built")
def test_the_countrys_extent_comes_from_its_outline():
    west, south, east, north = philippine_bounds()
    # West reaches Kalayaan, Palawan (the Kalayaan Island Group), which PSA counts as Philippine.
    assert 113.5 < west < 114.5 and 4 < south < 5 and 126.5 < east < 127.5 and 21 < north < 21.6


@pytest.mark.skipif(
    not HF_SNAPSHOT.exists() or not (PLACES / "country.geojson").exists(),
    reason="real snapshot or official places not available",
)
def test_the_real_snapshot():
    con = connect(open_raw(HF_SNAPSHOT), "check")
    build_projects(con)
    bidders = build_bidders(con)
    components = build_components(con, philippine_bounds())
    orphans = con.execute(
        "select count(*) from (select contract_id from bidders union all "
        "select contract_id from components) where contract_id not in "
        "(select contract_id from projects)"
    ).fetchone()[0]
    assert orphans == 0  # criterion 5
    assert bidders["pcab_id_share"] >= 0.97  # criterion 6
    assert components["components"] == 284_202
    assert components["points_outside_philippines"] == 0  # criterion 7: none on this snapshot
    twelve = con.execute(
        "select count(*) from components where contract_id = '24MC0100'"
    ).fetchone()[0]
    assert twelve == 12
