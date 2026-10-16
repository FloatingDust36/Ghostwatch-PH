import json

import pytest
from ghostwatch_pipeline.mock.geography import dpwh_region, load


@pytest.mark.parametrize(
    ("boundary", "province", "expected"),
    [
        ("Region I (Ilocos Region)", "Ilocos Norte", "Region I"),
        ("Region IV-A (Calabarzon)", "Cavite", "Region IV-A"),
        ("National Capital Region (NCR)", "Metropolitan Manila First District",
         "National Capital Region"),
        ("Cordillera Administrative Region (CAR)", "Benguet", "Cordillera Administrative Region"),
        ("Mimaropa Region", "Palawan", "Region IV-B"),
        ("Region VI (Western Visayas)", "Negros Occidental", "Negros Island Region"),
        ("Region VII (Central Visayas)", "Siquijor", "Negros Island Region"),
        ("Bangsamoro Autonomous Region In Muslim Mindanao (BARMM)", "Maguindanao", "BARMM"),
    ],
)  # fmt: skip
def test_boundary_regions_use_dpwh_names(boundary, province, expected):
    assert dpwh_region(boundary, province) == expected


def barangay_feature(town: str, code: str, coordinates: list) -> dict:
    return {
        "type": "Feature",
        "properties": {
            "ADM1_EN": "Region III (Central Luzon)",
            "ADM2_EN": "Bulacan",
            "ADM2_PCODE": "PH03014",
            "ADM3_EN": town,
            "ADM3_PCODE": f"PH03014{code[:2]}",
            "ADM4_EN": f"Barangay {code}",
            "ADM4_PCODE": f"PH03014{code}",
            "psgc_code": f"03014{code}",
        },
        "geometry": {"type": "Polygon", "coordinates": coordinates},
    }


def test_a_town_whose_only_barangay_has_no_shape_is_left_out(tmp_path):
    square = [[[120.8, 14.8], [120.81, 14.8], [120.81, 14.81], [120.8, 14.81], [120.8, 14.8]]]
    features = [
        barangay_feature("Hagonoy", "01001", square),
        barangay_feature("Ghost Town", "02001", []),  # empty shape: its town has no barangays
    ]
    (tmp_path / "barangays.geojson").write_text(
        json.dumps({"type": "FeatureCollection", "features": features}), encoding="utf-8"
    )
    geo = load(tmp_path)
    assert [t.name for t in geo.towns] == ["Hagonoy"]
    assert geo.towns[0].center != (0.0, 0.0)  # located from its barangay, not the default
