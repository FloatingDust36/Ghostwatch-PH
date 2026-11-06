"""Placing sites without a map point from everything the record says (A1 step 6, ADR 0019)."""

import numpy as np
import pytest
import shapely
from ghostwatch_pipeline.ledger.components import build_components, philippine_bounds
from ghostwatch_pipeline.ledger.placenames import PlaceNames
from ghostwatch_pipeline.ledger.projects import build_projects
from ghostwatch_pipeline.ledger.raw import connect, open_raw
from ghostwatch_pipeline.ledger.sites import BarangayShapes, build_sites
from ghostwatch_pipeline.ledger.textplace import Record, TextPlacer, place_unpinned
from ghostwatch_pipeline.paths import HF_SNAPSHOT, PSGC_DATAFILE
from ghostwatch_pipeline.paths import PLACES as PLACES_DIR
from ghostwatch_pipeline.places.psgc import Psgc, read_psgc

PLACES = {
    "0600000000": ("Region VI (Western Visayas)", "Reg"),
    "0600400000": ("Aklan", "Prov"),
    "0600407000": ("Ibajay", "Mun"),
    "0600407020": ("Maloco", "Bgy"),
    "0600407030": ("Poblacion", "Bgy"),
    "0600409000": ("Kalibo", "Mun"),
    "0600409030": ("Poblacion", "Bgy"),
    "0600600000": ("Antique", "Prov"),
    "0600613000": ("San Jose", "Mun"),
    "0603000000": ("Iloilo", "Prov"),
    "0603009000": ("Barotac Nuevo", "Mun"),
    "0603009010": ("Guintas", "Bgy"),
    "0603009020": ("Bisocol", "Bgy"),
    "0603028000": ("Leganes", "Mun"),
    "0603028005": ("Guintas", "Bgy"),
    "0601900000": ("Capiz", "Prov"),
    "0400000000": ("Region IV-A (CALABARZON)", "Reg"),
    "0401000000": ("Batangas", "Prov"),
    "0401025000": ("San Jose", "Mun"),
}


@pytest.fixture(scope="module")
def placer() -> TextPlacer:
    psgc = Psgc(
        names={c: n for c, (n, _) in PLACES.items()},
        levels={c: lvl for c, (_, lvl) in PLACES.items()},
    )
    return TextPlacer(PlaceNames.from_psgc(psgc))


def where(placer, **record):
    placement = placer.place(Record(**record))
    if placement is None:
        return None
    return (PLACES[placement.code][0], placement.level, placement.by)


def test_the_place_that_fits_every_name(placer):
    # Five barangays are named Guintas; the one in Barotac Nuevo fits all the names, and the
    # Capiz in a road's name doesn't count.
    assert where(
        placer,
        texts=("PAVEMENT MARKINGS ALONG ILOILO EAST COAST - CAPIZ RD AND GUINTAS - BAROTAC NUEVO",),
        province_labels=("ILOILO",),
    ) == ("Guintas", "barangay", "text")


def test_labels_alone_place_a_site_in_its_province(placer):
    assert where(placer, texts=("CONSTRUCTION OF SEAWALL",), province_labels=("AKLAN",)) == (
        "Aklan",
        "province",
        "text",
    )


def test_a_sites_own_names_count_before_the_projects(placer):
    # The project's description names two barangays (one per site); the site's own says which.
    assert where(
        placer,
        texts=("Asphalting of Brgy. Bisocol Road, Barotac Nuevo, Iloilo",),
        context=("ASPHALTING OF BRGY. GUINTAS ROAD AND BRGY. BISOCOL ROAD, BAROTAC NUEVO, ILOILO",),
    ) == ("Bisocol", "barangay", "text")


def test_the_office_breaks_a_tie_between_places_the_text_names(placer):
    record = {"texts": ("CONCRETING OF ROAD, SAN JOSE",)}
    assert where(placer, **record, office="Batangas 1st DEO", office_region="Region IV-A") == (
        "San Jose",
        "municipality",
        "text_and_office",
    )
    assert placer.place(Record(**record, office="Batangas 1st DEO")).code == "0401025000"
    # An office in Aklan: no San Jose there, but one in its region (Antique, Region VI).
    assert placer.place(Record(**record, office="Aklan DEO", office_region="Region VI")).code == (
        "0600613000"
    )


def test_a_tie_the_office_cant_break_goes_to_what_the_places_share(placer):
    # Two "Poblacion"s, in two Aklan towns: the province is what they share.
    assert where(placer, texts=("REPAIR OF BRGY. POBLACION HEALTH CENTER, AKLAN",)) == (
        "Aklan",
        "province",
        "text",
    )
    # Two San Joses in different regions, and an office that names neither: not placed.
    assert where(placer, texts=("ROAD, SAN JOSE",), office="Central Office") is None


def test_nothing_named_is_not_placed(placer):
    assert where(placer, texts=("CONSTRUCTION OF FLOOD CONTROL STRUCTURE",)) is None


def component(component_id, description, province="ILOILO"):
    return {
        "componentId": component_id,
        "description": description,
        "infraType": "Roads",
        "typeOfWork": "Road Upgrading",
        "region": "Region VI",
        "province": province,
        "coordinates": None,
    }


def test_sites_and_bare_projects_are_placed_in_the_ledger(tmp_path, raw_record, write_raw, placer):
    records = [
        raw_record(
            contractId="A",
            description="ASPHALTING OF BRGY. GUINTAS ROAD AND BRGY. BISOCOL ROAD, BAROTAC NUEVO",
            region="Region VI",
            province="Iloilo 2nd DEO",
            components=[
                component("C1", "Road Upgrading - Asphalting of Brgy. Guintas Road, Barotac Nuevo"),
                component("C2", "Road Upgrading - Asphalting of Brgy. Bisocol Road, Barotac Nuevo"),
            ],
        ),
        raw_record(contractId="B", description="CONCRETING OF BRGY. MALOCO FMR, IBAJAY, AKLAN"),
        raw_record(contractId="C", description="CONSTRUCTION OF FLOOD CONTROL STRUCTURE"),
    ]
    con = connect(open_raw(write_raw(tmp_path, records)), "v1")
    build_projects(con)
    build_components(con, (116.0, 4.0, 127.0, 22.0))
    nowhere = BarangayShapes(
        shapes=np.array([shapely.box(0, 0, 1, 1)]),
        barangay=np.array(["0600407020"], dtype=object),
        town=np.array(["0600407000"], dtype=object),
    )
    psgc = Psgc(names={}, levels={})
    build_sites(con, nowhere, psgc)
    counts = place_unpinned(con, placer)
    placed = con.execute(
        "select contract_id, site, psgc_barangay, psgc_municipality, psgc_province, psgc_region, "
        "placed_level, placed_by, snapshot_id from sites order by contract_id, site"
    ).fetchall()
    assert placed == [
        ("A", 1, "0603009010", "0603009000", "0603000000", "0600000000", "barangay", "text", "v1"),
        ("A", 2, "0603009020", "0603009000", "0603000000", "0600000000", "barangay", "text", "v1"),
        ("B", 1, "0600407020", "0600407000", "0600400000", "0600000000", "barangay", "text", "v1"),
    ]  # C names no place: no site
    assert counts["projects_without_components"] == 2
    assert counts["placed_from_description"] == 1
    assert counts["placed_by_level"]["barangay"] == 3


@pytest.mark.skipif(
    not HF_SNAPSHOT.exists()
    or not (PLACES_DIR / "barangays-detail.fgb").exists()
    or not PSGC_DATAFILE.exists(),
    reason="real snapshot, places, or PSGC not available",
)
def test_the_real_snapshot():
    con = connect(open_raw(HF_SNAPSHOT), "check")
    build_projects(con)
    build_components(con, philippine_bounds())
    psgc = read_psgc(PSGC_DATAFILE)
    names = PlaceNames.from_psgc(psgc)
    build_sites(con, BarangayShapes.read(PLACES_DIR / "barangays-detail.fgb"), psgc)
    counts = place_unpinned(con, TextPlacer(names))
    assert counts["not_placed"] < 50

    def placed(contract_id, site=1):
        level, code = con.execute(
            "select placed_level, coalesce(psgc_barangay, psgc_municipality, psgc_province, "
            "psgc_region) from sites where contract_id = ? and site = ?",
            [contract_id, site],
        ).fetchone()
        return level, names.places[code].name

    assert placed("25DF0242") == ("barangay", "Pasong Buaya II")  # "PASONG BUAYA 2 … IMUS"
    assert placed("24OE0215") == ("municipality", "City of Manila")  # Bacood isn't official
    assert placed("25LB0045") == ("barangay", "Baliok")
    assert placed("24GA0197") == ("barangay", "Maloco")
    assert placed("24GG0272") == ("barangay", "Guintas")  # in Barotac Nuevo, despite "Capiz Rd"
    assert (
        names.places[
            names.places[
                con.execute(
                    "select psgc_barangay from sites where contract_id = '24GG0272'"
                ).fetchone()[0]
            ].municipality
        ].name
        == "Barotac Nuevo"
    )
    # 15AG0150: three barangay roads, each site at its own barangay
    assert [placed("15AG0150", s)[1] for s in (1, 2, 3)] == ["Balayang", "Bisocol", "Maawi"]
