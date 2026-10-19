import json

import pytest
import shapely
from ghostwatch_pipeline.mock.geography import (
    BARMM,
    REGION_LABELS,
    REGION_ORDER,
    Area,
    Geography,
    dpwh_region,
    load,
)


@pytest.mark.parametrize(
    ("psa", "expected"),
    [
        ("Region I (Ilocos Region)", "Region I"),
        ("Region IV-A (CALABARZON)", "Region IV-A"),
        ("National Capital Region (NCR)", "National Capital Region"),
        ("Cordillera Administrative Region (CAR)", "Cordillera Administrative Region"),
        ("MIMAROPA Region", "Region IV-B"),
        ("Negros Island Region (NIR)", "Negros Island Region"),
        ("Bangsamoro Autonomous Region In Muslim Mindanao (BARMM)", BARMM),
    ],
)
def test_psa_regions_use_dpwh_names(psa, expected):
    assert dpwh_region(psa) == expected


def test_every_dpwh_region_has_a_label_north_to_south():
    assert len(REGION_ORDER) == 18
    assert REGION_ORDER[0] == "National Capital Region"
    assert REGION_ORDER[-1] == BARMM
    assert REGION_LABELS["Region III"] == "Central Luzon (Region III)"
    assert REGION_LABELS["Region IV-B"] == "MIMAROPA Region"


def barangay_feature(name: str, code: str, town: str, coordinates: list, **place) -> dict:
    properties = {
        "name": name,
        "psgc": code,
        "region": "Region III (Central Luzon)",
        "region_psgc": "0300000000",
        "province": "Bulacan",
        "province_psgc": "0301400000",
        "province_key": "0301400000",
        "town": town,
        "town_psgc": code[:7] + "000",
        **place,
    }
    return {"type": "Feature", "properties": properties,
            "geometry": {"type": "Polygon", "coordinates": coordinates}}  # fmt: skip


SQUARE = [[[120.8, 14.8], [120.81, 14.8], [120.81, 14.81], [120.8, 14.81], [120.8, 14.8]]]


def write(folder, features) -> None:
    (folder / "barangays.geojson").write_text(
        json.dumps({"type": "FeatureCollection", "features": features}), encoding="utf-8"
    )


def test_a_town_whose_only_barangay_has_no_shape_is_left_out(tmp_path):
    write(
        tmp_path,
        [
            barangay_feature("Barangay 1", "0301401001", "Hagonoy", SQUARE),
            barangay_feature("Barangay 2", "0301402001", "Ghost Town", []),  # empty shape
        ],
    )
    geo = load(tmp_path)
    assert [t.name for t in geo.towns] == ["Hagonoy"]
    assert geo.towns[0].center != (0.0, 0.0)  # located from its barangay, not the default
    assert geo.barangays[0].psgc == "0301401001"


def test_regions_come_out_north_to_south(tmp_path):
    north = {"region": "Region I (Ilocos Region)", "region_psgc": "0100000000",
             "province": "Ilocos Norte", "province_psgc": "0102800000",
             "province_key": "0102800000"}  # fmt: skip
    write(
        tmp_path,
        [
            barangay_feature("Barangay 1", "0301401001", "Hagonoy", SQUARE),
            barangay_feature("Barangay 1", "0102801001", "Adams", SQUARE, **north),
        ],
    )
    geo = load(tmp_path)
    assert [r.name for r in geo.regions] == ["Region I", "Region III"]
    assert {p.name: geo.regions[p.parent].name for p in geo.provinces} == {
        "Ilocos Norte": "Region I",
        "Bulacan": "Region III",
    }


def row_of_squares() -> Geography:
    """Four touching unit squares in a row: two towns of two barangays, each town its own
    province, both provinces in one region."""
    regions = [Area("Region III", "", -1)]
    provinces = [Area("Bulacan", "", 0), Area("Pampanga", "", 0)]
    towns = [Area("Malolos", "", 0), Area("Apalit", "", 1)]
    barangays = [Area(f"B{k}", "", k // 2) for k in range(4)]
    shapes = [shapely.box(k, 0, k + 1, 1) for k in range(4)]
    return Geography(regions, provinces, towns, barangays, shapes)


def test_borders_outline_every_unit_of_each_level_coast_included():
    borders = row_of_squares().borders()

    def drawn(level: str):
        return shapely.union_all([shapely.LineString(line) for line in borders[level]])

    coast = shapely.box(0, 0, 4, 1).boundary
    assert drawn("region").equals(coast)  # one region: just its outline
    between_provinces = shapely.LineString([(2, 0), (2, 1)])
    assert drawn("province").equals(shapely.union_all([coast, between_provinces]))
    assert drawn("municipality").equals(drawn("province"))
    between_barangays = [shapely.LineString([(x, 0), (x, 1)]) for x in (1, 2, 3)]
    assert drawn("barangay").equals(shapely.union_all([coast, *between_barangays]))


def test_a_province_outline_is_its_barangays_joined():
    geo = row_of_squares()
    bulacan, pampanga = geo.area_shapes("province")
    assert bulacan.equals(shapely.box(0, 0, 2, 1))
    assert pampanga.equals(shapely.box(2, 0, 4, 1))
