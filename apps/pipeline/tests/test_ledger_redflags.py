"""The record's red flags (A1 step 6)."""

import datetime

import numpy as np
import pytest
import shapely
from ghostwatch_core.ledger.components import build_components
from ghostwatch_core.ledger.placenames import PlaceNames
from ghostwatch_core.ledger.projects import build_projects
from ghostwatch_core.ledger.raw import connect, open_raw
from ghostwatch_core.ledger.redflags import (
    LabelCheck,
    build_red_flags,
)
from ghostwatch_core.ledger.sites import BarangayShapes, place_components
from ghostwatch_pipeline.ledger.reference import geographic_provinces, read_barangay_shapes
from ghostwatch_pipeline.paths import HF_SNAPSHOT, PLACES, PSGC_DATAFILE
from ghostwatch_pipeline.places.psgc import Psgc, read_psgc

PLACE_LIST = {
    "0300000000": ("Region III (Central Luzon)", "Reg"),
    "0301400000": ("Bulacan", "Prov"),
    "0301410000": ("City of Malolos", "City"),
    "0301410001": ("Atlag", "Bgy"),
    "0600000000": ("Region VI (Western Visayas)", "Reg"),
    "0601900000": ("Capiz", "Prov"),
    "1300000000": ("National Capital Region (NCR)", "Reg"),
    "1380600000": ("City of Manila", "City"),
    "1380600001": ("Barangay 1", "Bgy"),
    "1100000000": ("Region XI (Davao Region)", "Reg"),
    "1102400000": ("Davao del Sur", "Prov"),
    "1130700000": ("City of Davao", "City"),  # in no province; lies in Davao del Sur
    "1130700010": ("Baliok", "Bgy"),
    "1900000000": ("Bangsamoro Autonomous Region in Muslim Mindanao (BARMM)", "Reg"),
    "1908700000": ("Maguindanao del Norte", "Prov"),
    "1908800000": ("Maguindanao del Sur", "Prov"),
    "1908801000": ("Datu Abdullah Sangki", "Mun"),
    "1908801001": ("Poblacion", "Bgy"),
}
PSGC = Psgc(
    names={c: n for c, (n, _) in PLACE_LIST.items()},
    levels={c: lvl for c, (_, lvl) in PLACE_LIST.items()},
)
NAMES = PlaceNames.from_psgc(PSGC)
CHECK = LabelCheck(NAMES, {"1130700000": "1102400000"})
# Land: a barangay each in Malolos, Manila, Davao City, and Datu Abdullah Sangki. Water elsewhere.
SHAPES = BarangayShapes(
    shapes=np.array(
        [
            shapely.box(120.0, 14.0, 120.1, 14.1),
            shapely.box(121.0, 14.5, 121.1, 14.6),
            shapely.box(125.5, 7.0, 125.6, 7.1),
            shapely.box(124.4, 7.0, 124.5, 7.1),
        ]
    ),
    barangay=np.array(["0301410001", "1380600001", "1130700010", "1908801001"], dtype=object),
    town=np.array(["0301410000", "1380600000", "1130700000", "1908801000"], dtype=object),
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


PROJECT_A = [
    component("C1", 14.05, 120.05),  # agrees
    component("C2", 14.05, 120.05, "CAPIZ", "Region VI"),  # both labels disagree
    component("C3", 14.55, 121.05, "METROPOLITAN MANILA", "NCR"),  # the capital region: agrees
    component("C4", 7.05, 125.55, "DAVAO DEL SUR", "Region XI"),  # a city in no province: agrees
    component("C5", 7.05, 124.45, "MAGUINDANAO", "BARMM"),  # a divided province: agrees
    component("C6", 14.05, 120.05, "BULACAN", "Region VI"),  # only the region disagrees
    component("C7", 14.05, 119.95, "CAPIZ", "Region III"),  # 5 km offshore: still checked
    component("C8", 14.05, 119.5, "CAPIZ", "Region VI"),  # 54 km offshore: far, labels not judged
    component("C9"),  # no coordinates
    component("C10", 14.05, 120.05, None, None),  # no labels
]


def build(tmp_path, raw_record, write_raw, records):
    con = connect(open_raw(write_raw(tmp_path, records)), "v1")
    build_projects(con)
    build_components(con)
    place_components(con, SHAPES, PSGC, NAMES)
    return con, build_red_flags(con, CHECK)


def flags_of(con, contract_id):
    (flags,) = con.execute(
        "select red_flags from projects where contract_id = ?", [contract_id]
    ).fetchone()
    return [(f["component"], f["code"], f["field"], f["value"], f["found"]) for f in flags]


def test_each_components_red_flags(tmp_path, raw_record, write_raw):
    con, counts = build(
        tmp_path, raw_record, write_raw, [raw_record(contractId="A", components=PROJECT_A)]
    )
    flags = flags_of(con, "A")
    far = [f for f in flags if f[1] == "far_offshore"]
    assert len(far) == 1 and far[0][:4] == (
        8,
        "far_offshore",
        "components[].coordinates",
        "14.05, 119.5",
    )
    assert far[0][4].endswith(" m from the nearest barangay")
    assert [f for f in flags if f[1] != "far_offshore"] == [
        (2, "location_mismatch", "components[].province", "CAPIZ", "Bulacan"),
        (2, "location_mismatch", "components[].region", "Region VI", "Region III (Central Luzon)"),
        (6, "location_mismatch", "components[].region", "Region VI", "Region III (Central Luzon)"),
        (7, "location_mismatch", "components[].province", "CAPIZ", "Bulacan"),
        (9, "no_coordinates", "components[].coordinates", None, None),
        (10, "province_empty", "components[].province", None, None),
        (10, "region_empty", "components[].region", None, None),
    ]
    assert counts["location_mismatch"] == 4
    assert counts["location_mismatch_by_field"] == {
        "components[].province": 2,
        "components[].region": 2,
    }
    assert counts["projects_with_red_flags"] == 1


def test_a_city_in_no_province_is_named_by_the_province_it_lies_in(tmp_path, raw_record, write_raw):
    record = raw_record(
        contractId="D", components=[component("C1", 7.05, 125.55, "CAPIZ", "Region XI")]
    )
    con, _ = build(tmp_path, raw_record, write_raw, [record])
    assert flags_of(con, "D") == [
        (1, "location_mismatch", "components[].province", "CAPIZ", "Davao del Sur")
    ]


def test_the_whole_projects_red_flags(tmp_path, raw_record, write_raw):
    records = [
        raw_record(contractId="B", components=[], budget=0.0),
        raw_record(
            contractId="C",
            components=[component("C1", 14.05, 120.05)],
            budget=1000.0,
            advertisementDate="2024-05-01 00:00:00.0000000",
            bidSubmissionDeadline="01/01/1900 12:00:00 AM",
            dateOfAward="2024-04-01 00:00:00.0000000",
            startDate=datetime.date(2024, 6, 20),
            completionDate=datetime.date(2024, 6, 1),
        ),
    ]
    con, counts = build(tmp_path, raw_record, write_raw, records)
    assert flags_of(con, "B") == [
        (None, "budget_zero", "budget", "0", "not recorded"),
        (None, "no_components", "components[]", None, None),
    ]
    assert flags_of(con, "C") == [
        (
            None,
            "awarded_before_advertised",
            "dateOfAward",
            "2024-04-01",
            "advertisementDate 2024-05-01",
        ),
        (None, "completed_before_start", "completionDate", "2024-06-01", "startDate 2024-06-20"),
        (
            None,
            "placeholder_date",
            "bidSubmissionDeadline",
            "01/01/1900 12:00:00 AM",
            "a stand-in date, not a real one",
        ),
    ]
    assert counts["no_components"] == 1 and counts["placeholder_date"] == 1


def test_a_clean_record_has_no_red_flags(tmp_path, raw_record, write_raw):
    record = raw_record(contractId="E", components=[component("C1", 14.05, 120.05)], budget=5.0)
    con, counts = build(tmp_path, raw_record, write_raw, [record])
    assert flags_of(con, "E") == []
    assert counts["projects_with_red_flags"] == 0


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
    counts = build_red_flags(con, LabelCheck(names, geographic_provinces(PLACES)))
    # Spec criterion 16
    assert counts["no_components"] == 6_791
    assert counts["no_coordinates"] == 32_519
    assert counts["far_offshore"] == 64
    assert counts["province_empty"] == 17
    assert counts["region_empty"] == 17
    assert counts["placeholder_date"] == 632
    assert counts["budget_zero"] == 7_266
    assert counts["completed_before_start"] == 6
    assert counts["awarded_before_advertised"] == 1

    def mismatches(contract_id, field):
        return [
            f for f in flags_of(con, contract_id) if f[1] == "location_mismatch" and f[2] == field
        ]

    # Criteria 13 and 14
    assert any(
        f[3] == "CAPIZ" and f[4] == "Cotabato"
        for f in mismatches("24MC0100", "components[].province")
    )
    assert any(
        f[3] == "SORSOGON" and f[4] == "Northern Samar"
        for f in mismatches("15FL0081", "components[].province")
    )
    assert mismatches("24J00184", "components[].region")
    assert not mismatches("24J00184", "components[].province")
    assert any(f[1] == "far_offshore" for f in flags_of(con, "22FC0015"))
    print(counts)
