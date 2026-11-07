"""PSA's official names, and matching a component's region or province label to them (A1 step 4)."""

import duckdb
import pytest
from ghostwatch_pipeline.ledger.placenames import PlaceNames, words
from ghostwatch_pipeline.ledger.sites import PROVINCE_LABEL, REGION_LABEL
from ghostwatch_pipeline.paths import HF_SNAPSHOT, PSGC_DATAFILE
from ghostwatch_pipeline.places.psgc import Psgc, read_psgc

# A few places, with PSA's code structure (region, province, city or municipality, barangay digits).
PLACES = {
    "0300000000": ("Region III (Central Luzon)", "Reg"),
    "0301400000": ("Bulacan", "Prov"),
    "0301410000": ("City of Malolos", "City"),
    "0600000000": ("Region VI (Western Visayas)", "Reg"),
    "0402100000": ("Cavite", "Prov"),
    "0402109000": ("City of Imus", "City"),
    "1200000000": ("Region XII (SOCCSKSARGEN)", "Reg"),
    "1204700000": ("Cotabato", "Prov"),
    "1300000000": ("National Capital Region (NCR)", "Reg"),
    "1380600000": ("City of Manila", "City"),
    "1100000000": ("Region XI (Davao Region)", "Reg"),
    "1130700000": ("City of Davao", "City"),
    "1130700010": ("Baliok", "Bgy"),
    "1130700020": ("Sto. Ni�o", "Bgy"),  # PSA's file spells ñ as an unreadable character
    "1900000000": ("Bangsamoro Autonomous Region in Muslim Mindanao (BARMM)", "Reg"),
    "1908700000": ("Maguindanao del Norte", "Prov"),
    "1908800000": ("Maguindanao del Sur", "Prov"),
    "1999801000": ("Cotabato City", "City"),  # a city in no province, sharing a province's name
}


@pytest.fixture(scope="module")
def names() -> PlaceNames:
    return PlaceNames.from_psgc(
        Psgc(
            names={c: n for c, (n, _) in PLACES.items()},
            levels={c: lvl for c, (_, lvl) in PLACES.items()},
        )
    )


def named(names: PlaceNames, label: str, levels=PROVINCE_LABEL) -> list[str]:
    return [names.places[c].name for c in names.label(label, levels)]


def test_words_are_compared_plainly():
    assert words("Sto. Niño") == ["santo", "nino"] == words("STO. NINO")
    assert words("Pasong Buaya II") == ["pasong", "buaya", "2"]
    assert words("CITY OF IMUS") == ["city", "of", "imus"]


def test_a_province_label_names_the_province_not_a_city_of_the_same_name(names):
    assert named(names, "COTABATO") == ["Cotabato"]
    assert named(names, "COTABATO (NORTH COTABATO)") == ["Cotabato"]  # either part of a bracket
    assert named(names, "BULACAN") == ["Bulacan"]


def test_a_label_can_name_a_region_or_a_city_in_no_province(names):
    assert named(names, "METROPOLITAN MANILA") == ["National Capital Region (NCR)"]
    assert named(names, "COTABATO CITY", ("municipality",)) == ["Cotabato City"]
    assert named(names, "IMUS CITY") == ["City of Imus"]  # only a city matches: it is what's named


def test_region_labels_by_psa_and_dpwh_names(names):
    for label in ("Region VI", "REGION VI", "WESTERN VISAYAS", "Region VI (Western Visayas)"):
        assert named(names, label, REGION_LABEL) == ["Region VI (Western Visayas)"]
    assert named(names, "NCR", REGION_LABEL) == ["National Capital Region (NCR)"]


def test_a_divided_province_names_both_and_shares_their_region(names):
    both = names.label("MAGUINDANAO", PROVINCE_LABEL)
    assert [names.places[c].name for c in both] == ["Maguindanao del Norte", "Maguindanao del Sur"]
    assert names.places[names.shared(both)].name.startswith("Bangsamoro")


def test_a_label_naming_nothing_official_names_nothing(names):
    assert names.label("SOMEWHERE ELSE", PROVINCE_LABEL) == ()
    assert names.label("", PROVINCE_LABEL) == ()
    assert names.label(None, REGION_LABEL) == ()


def test_places_know_what_they_are_in(names):
    assert names.codes("1130700010") == ("1130700010", "1130700000", None, "1100000000")
    assert names.places["1130700020"].name == "Sto. Niño"
    assert names.codes("1204700000") == (None, None, "1204700000", "1200000000")


@pytest.mark.skipif(
    not PSGC_DATAFILE.exists() or not HF_SNAPSHOT.exists(),
    reason="PSA's PSGC file or the real snapshot not available",
)
def test_every_real_label_names_an_official_place():
    real = PlaceNames.from_psgc(read_psgc(PSGC_DATAFILE))
    con = duckdb.connect()
    for field, levels in (("province", PROVINCE_LABEL), ("region", REGION_LABEL)):
        labels = [
            v
            for (v,) in con.execute(
                f"select distinct u.c.{field} from '{HF_SNAPSHOT.as_posix()}' r, "
                f"unnest(r.components) u(c) where nullif(trim(u.c.{field}), '') is not null"
            ).fetchall()
        ]
        assert labels and all(real.label(label, levels) for label in labels), field
    assert [
        real.places[c].name for c in real.label("COTABATO (NORTH COTABATO)", PROVINCE_LABEL)
    ] == ["Cotabato"]
    assert len(real.label("MAGUINDANAO", PROVINCE_LABEL)) == 2
