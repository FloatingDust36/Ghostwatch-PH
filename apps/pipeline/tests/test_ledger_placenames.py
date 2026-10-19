"""Reading official place names in text (A1 step 4)."""

import pytest
from ghostwatch_pipeline.ledger.placenames import PlaceNames, words
from ghostwatch_pipeline.paths import PSGC_DATAFILE
from ghostwatch_pipeline.places.psgc import Psgc, read_psgc

# A few real places, with PSA's code structure (region, province, town, barangay digits).
PLACES = {
    "0600000000": ("Region VI (Western Visayas)", "Reg"),
    "0600400000": ("Aklan", "Prov"),
    "0600407000": ("Ibajay", "Mun"),
    "0600407020": ("Maloco", "Bgy"),
    "0600407040": ("San Jose", "Bgy"),
    "0600407050": ("Rizal", "Bgy"),
    "0603000000": ("Iloilo", "Prov"),
    "0603009000": ("Barotac Nuevo", "Mun"),
    "0603009010": ("Guintas", "Bgy"),
    "0603028000": ("Leganes", "Mun"),
    "0603028005": ("Guintas", "Bgy"),
    "0601900000": ("Capiz", "Prov"),
    "0400000000": ("Region IV-A (CALABARZON)", "Reg"),
    "0402100000": ("Cavite", "Prov"),
    "0402109000": ("City of Imus", "City"),
    "0402109040": ("Pasong Buaya I", "Bgy"),
    "0402109041": ("Pasong Buaya II", "Bgy"),
    "0401000000": ("Batangas", "Prov"),
    "0401025000": ("San Jose", "Mun"),
    "1300000000": ("National Capital Region (NCR)", "Reg"),
    "1380600000": ("City of Manila", "City"),
    "1380601000": ("Tondo I/II", "SubMun"),
    "1380601001": ("Barangay 1", "Bgy"),
    "1100000000": ("Region XI (Davao Region)", "Reg"),
    "1130700000": ("City of Davao", "City"),
    "1130700010": ("Baliok", "Bgy"),
    "1130700020": ("Sto. Ni�o", "Bgy"),  # PSA's file spells ñ as an unreadable character
}


@pytest.fixture(scope="module")
def names() -> PlaceNames:
    psgc = Psgc(
        names={c: n for c, (n, _) in PLACES.items()},
        levels={c: lvl for c, (_, lvl) in PLACES.items()},
    )
    return PlaceNames.from_psgc(psgc)


def found(names: PlaceNames, text: str) -> list[tuple[str, list[str]]]:
    """Each name found, with the names of the places it could be."""
    return [(m.words, sorted(names.places[c].name for c in m.places)) for m in names.find(text)]


def test_words_are_compared_plainly():
    assert words("BRGY. PASONG BUAYA 2 (MEADOWVILLE), CITY OF IMUS") == [
        "barangay",
        "pasong",
        "buaya",
        "2",
        "meadowville",
        "city",
        "of",
        "imus",
    ]
    assert words("Sto. Niño") == ["santo", "nino"] == words("STO. NINO")
    assert words("Pasong Buaya II") == ["pasong", "buaya", "2"]


def test_a_marked_barangay_with_its_city_and_province(names):
    text = "REHABILITATION OF MULTI PURPOSE BLDG. AT BRGY. PASONG BUAYA 2 (MEADOWVILLE), CITY OF IMUS, CAVITE"
    assert found(names, text) == [
        ("pasong buaya 2", ["Pasong Buaya II"]),
        ("city of imus", ["City of Imus"]),
        ("cavite", ["Cavite"]),
    ]


def test_city_names_in_all_their_forms(names):
    for text in ("IMUS CITY", "CITY OF IMUS", "IMUS, CAVITE"):
        assert found(names, text)[0][1] == ["City of Imus"]
    assert found(names, "BRGY. BALIOK, DAVAO CITY") == [
        ("baliok", ["Baliok"]),
        ("davao city", ["City of Davao"]),
    ]


def test_a_neighbourhood_name_is_not_a_place(names):
    assert found(names, "REHABILITATION OF BACOOD PUMPING STATION, MANILA CITY") == [
        ("manila city", ["City of Manila"])
    ]


def test_a_barangay_named_by_the_town_after_it(names):
    # Three barangays are named Guintas; the town that follows says which.
    mention = names.find("PAVEMENT MARKINGS AND GUINTAS - BAROTAC NUEVO")[0]
    assert [names.places[c].municipality for c in mention.places] == ["0603009000"]


def test_an_unmarked_barangay_name_alone_is_not_read(names):
    assert found(names, "CONCRETING OF ROAD, SAN JOSE") == [("san jose", ["San Jose"])]
    assert names.places[names.find("ROAD, SAN JOSE")[0].places[0]].level == "municipality"
    assert found(names, "DRAINAGE ALONG GUINTAS") == []


def test_a_street_named_for_a_place_is_not_a_place(names):
    assert found(names, "RIZAL AVE. EXTENSION, IBAJAY, AKLAN") == [
        ("ibajay", ["Ibajay"]),
        ("aklan", ["Aklan"]),
    ]
    assert found(names, "ILOILO EAST COAST - CAPIZ RD") == [("iloilo", ["Iloilo"])]


def test_manilas_numbered_barangays_and_districts(names):
    assert found(names, "BRGY. 1, TONDO, MANILA") == [
        ("barangay 1", ["Barangay 1"]),
        ("tondo", ["City of Manila"]),  # a district stands for its city
        ("manila", ["City of Manila"]),
    ]


def test_regions_by_psa_and_dpwh_names(names):
    assert found(names, "REGION VI")[0][1] == ["Region VI (Western Visayas)"]
    assert found(names, "WESTERN VISAYAS")[0][1] == ["Region VI (Western Visayas)"]
    assert found(names, "METRO MANILA")[0][1] == ["National Capital Region (NCR)"]


def test_places_know_what_they_are_in(names):
    baliok = names.places["1130700010"]
    assert (baliok.municipality, baliok.province, baliok.region) == (
        "1130700000",
        None,  # Davao City is in no province
        "1100000000",
    )
    assert names.places["1130700020"].name == "Sto. Niño"
    assert found(names, "BRGY. STO. NINO, DAVAO CITY")[0][1] == ["Sto. Niño"]


@pytest.fixture(scope="module")
def real() -> PlaceNames:
    return PlaceNames.from_psgc(read_psgc(PSGC_DATAFILE))


@pytest.mark.skipif(not PSGC_DATAFILE.exists(), reason="PSA's PSGC file not downloaded")
@pytest.mark.parametrize(
    ("text", "expected"),
    [
        (
            (
                "REHABILITATION/COMPLETION OF MULTI PURPOSE BLDG. AT BRGY. PASONG BUAYA 2 "
                "(MEADOWVILLE), CITY OF IMUS, CAVITE"
            ),
            # "Cavite" is the province and Cavite City: step 6 reads which (Imus is in the province)
            ["Pasong Buaya II", "City of Imus", "Cavite"],
        ),
        (
            "CONSTRUCTION OF MULTI-PURPOSE BUILDING BRGY. BALIOK, DAVAO CITY",
            ["Baliok", "City of Davao"],
        ),
        (
            "CONCRETING OF BRGY. MALOCO FMR, BRGY. MALOCO, IBAJAY, AKLAN",
            ["Maloco", "Maloco", "Ibajay", "Aklan"],
        ),
        ("REHABILITATION OF BACOOD PUMPING STATION, MANILA CITY", ["City of Manila"]),
    ],
)
def test_real_descriptions(real, text, expected):
    mentions = real.find(text)
    assert len(mentions) == len(expected)
    for mention, name in zip(mentions, expected, strict=True):
        assert name in {real.places[c].name for c in mention.places}


@pytest.mark.skipif(not PSGC_DATAFILE.exists(), reason="PSA's PSGC file not downloaded")
def test_real_guintas_and_san_jose(real):
    guintas = real.find("GUINTAS - BAROTAC NUEVO")[0]
    assert [real.places[real.places[c].municipality].name for c in guintas.places] == [
        "Barotac Nuevo"
    ]
    san_jose = real.find("CONCRETING OF ROAD, SAN JOSE")[0]
    assert len(san_jose.places) == 10  # ten cities and municipalities; barangays not read
    assert {real.places[c].level for c in san_jose.places} == {"municipality"}
