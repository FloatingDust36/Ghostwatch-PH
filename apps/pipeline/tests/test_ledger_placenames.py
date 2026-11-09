"""PSA's official names, and matching a component's region or province label to them (A1 step 4).

Checked with PSA's real list and labels from the real snapshot. No real example, so untested (A1
plan, step 11): a label naming nothing official (every real label names a place)."""

import duckdb
import pytest
from ghostwatch_core.ledger.placenames import PlaceNames, words
from ghostwatch_core.ledger.sites import PROVINCE_LABEL, REGION_LABEL
from ghostwatch_pipeline.paths import HF_SNAPSHOT


@pytest.fixture(scope="module")
def names(reference) -> PlaceNames:
    return reference.names


@pytest.fixture(scope="module")
def labels(raw) -> dict[str, set]:
    """Every province and region label the real components carry."""
    con = duckdb.connect()
    return {
        field: {
            v
            for (v,) in con.execute(
                f"select distinct u.c.{field} from '{HF_SNAPSHOT.as_posix()}' r, "
                f"unnest(r.components) u(c)"
            ).fetchall()
        }
        for field in ("province", "region")
    }


def named(names: PlaceNames, label: str, levels=PROVINCE_LABEL) -> list[str]:
    return [names.places[c].name for c in names.label(label, levels)]


def test_words_are_compared_plainly():
    assert words("Sto. Niño") == ["santo", "nino"] == words("STO. NINO")
    assert words("Pasong Buaya II") == ["pasong", "buaya", "2"]
    assert words("CITY OF IMUS") == ["city", "of", "imus"]


def test_a_province_label_names_the_province_not_a_city_of_the_same_name(names, labels):
    for label, place in (
        ("COTABATO (NORTH COTABATO)", "Cotabato"),  # not the City of Cotabato; either part
        ("SOUTH COTABATO", "South Cotabato"),
        ("BULACAN", "Bulacan"),
    ):
        assert label in labels["province"]
        assert named(names, label) == [place]


def test_a_label_can_name_a_region_or_a_city(names, labels):
    assert {"METROPOLITAN MANILA", "CITY OF ISABELA"} <= labels["province"]
    assert named(names, "METROPOLITAN MANILA") == ["National Capital Region (NCR)"]
    assert named(names, "CITY OF ISABELA") == ["City of Isabela"]


def test_region_labels_by_dpwh_names(names, labels):
    for label, region in (
        ("Region VI", "Region VI (Western Visayas)"),
        ("National Capital Region", "National Capital Region (NCR)"),
        ("Bangsamoro Autonomous Region in Muslim Mindanao",
         "Bangsamoro Autonomous Region In Muslim Mindanao (BARMM)"),
    ):  # fmt: skip
        assert label in labels["region"]
        assert named(names, label, REGION_LABEL) == [region]


def test_a_divided_province_names_both_and_shares_their_region(names, labels):
    assert "MAGUINDANAO" in labels["province"]
    both = names.label("MAGUINDANAO", PROVINCE_LABEL)
    assert [names.places[c].name for c in both] == ["Maguindanao del Norte", "Maguindanao del Sur"]
    assert names.places[names.shared(both)].name.startswith("Bangsamoro")


def test_a_blank_label_names_nothing(names, labels):
    assert None in labels["province"] and None in labels["region"]
    assert names.label(None, PROVINCE_LABEL) == ()
    assert names.label(None, REGION_LABEL) == ()


def test_places_know_what_they_are_in(names):
    # Baliok, in Davao City (a city in no province)
    assert names.codes("1130700010") == ("1130700010", "1130700000", None, "1100000000")
    # PSA's file spells ñ as an unreadable character; the name reads right.
    assert names.places["0105512023"].name == "Sto. Niño"
    assert names.codes("1204700000") == (None, None, "1204700000", "1200000000")  # Cotabato


def test_every_real_label_names_an_official_place(names, labels):
    for field, levels in (("province", PROVINCE_LABEL), ("region", REGION_LABEL)):
        real = [v for v in labels[field] if v and v.strip()]
        assert real and all(names.label(label, levels) for label in real), field
