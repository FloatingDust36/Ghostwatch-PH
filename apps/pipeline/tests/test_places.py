"""Official places: reading PSA's PSGC and matching NAMRIA's shapes to it.

Checked on PSA's real files and NAMRIA's real barangay shapes, matched once per test run."""

import pyogrio
import pytest
from ghostwatch_pipeline.paths import HDX_BOUNDARIES, PSGC_CHANGES, PSGC_DATAFILE
from ghostwatch_pipeline.places.match import Shape, match, norm
from ghostwatch_pipeline.places.psgc import read_changes, read_psgc

HAS_FILES = PSGC_DATAFILE.exists() and PSGC_CHANGES.exists() and HDX_BOUNDARIES.exists()


@pytest.mark.parametrize(
    ("a", "b"),
    [
        ("Alay-Nangbabaan (Alay 15-B)", "Alay-Nangbabaan"),
        ("Sta. Maria", "Santa Maria"),
        ("Aniban I", "Aniban 1"),
        ("Santo Niño (Pob.)", "Sto. Nino"),
        ("City of Malolos", "Malolos City"),
    ],
)
def test_names_that_mean_the_same_place(a, b):
    assert norm(a) == norm(b)


def test_different_names_stay_different():
    assert norm("Aniban I") != norm("Aniban II")
    assert norm("Mambog 3") != norm("Mambog 4")


@pytest.fixture(scope="module")
def psgc():
    if not HAS_FILES:
        pytest.skip("PSA's files or NAMRIA's shapes missing")
    return read_psgc(PSGC_DATAFILE)


@pytest.fixture(scope="module")
def changes(psgc):
    return read_changes(PSGC_CHANGES)


@pytest.fixture(scope="module")
def shapes(psgc) -> list[Shape]:
    """NAMRIA's barangay shapes (their codes and names; the outlines aren't needed here)."""
    gdb = next(HDX_BOUNDARIES.rglob("*.gdb"))
    while any(child.suffix == ".gdb" for child in gdb.iterdir()):
        gdb = next(child for child in gdb.iterdir() if child.suffix == ".gdb")
    columns = ["adm4_pcode", "adm4_name", "adm3_name", "adm3_pcode"]
    meta, _, _, fields = pyogrio.raw.read(
        gdb, layer="phl_admin4", columns=columns, read_geometry=False
    )
    f = dict(zip(meta["fields"], fields, strict=True))
    return [
        Shape(code.removeprefix("PH"), name, town, town_code)
        for code, name, town, town_code in zip(
            f["adm4_pcode"], f["adm4_name"], f["adm3_name"], f["adm3_pcode"], strict=True
        )
    ]


@pytest.fixture(scope="module")
def result(shapes, psgc, changes):
    return match(shapes, psgc, changes)


def shape(shapes: list[Shape], name: str, town: str) -> int:
    """The index of the one shape with this name in this municipality."""
    (i,) = [i for i, s in enumerate(shapes) if s.name == name and town in s.town]
    return i


def test_reads_the_psgc_and_its_hierarchy(psgc):
    assert psgc.names["1380610029"] == "Barangay 714"
    assert psgc.by_old_code["133910029"] == "1380610029"
    assert psgc.town_of("1380610029") == "1380600000"  # Manila's district (Malate) -> the city
    assert psgc.town_of("0301410001") == "0301410000"
    assert psgc.province_of("0301410001") == "0301400000"
    assert psgc.province_of("1380610029") is None  # NCR cities are in no province
    assert psgc.region_of("0301410001") == "0300000000"


def test_reads_merges_divisions_and_renamings(changes):
    assert changes.merges["0402103080"] == ["0402103011", "0402103037", "0402103038"]  # Mabolo
    assert changes.divisions["1380100176"] == (
        "Barangay 176",
        [f"13801001{n}" for n in range(89, 95)],  # Barangay 176-A to 176-F, Caloocan
    )
    assert changes.carved["1903617146"] == "1903617099"  # Angoyao, from Patani (Marawi)
    assert changes.renamed["0803728015"] == "Gimiranat East"
    assert changes.recoded["1906609035"] == "0906609035"  # transferred out of BARMM


@pytest.mark.parametrize(
    ("name", "town", "code", "reason"),
    [
        ("Anilao", "Malolos", "0301410001", "same code"),
        ("Maragondong", "Dagami", "0803717033", "same code, similar spelling (review)"),
        ("Agapito del Rosario", "Angeles City", "0330100001", "PSA correspondence or transfer"),
        ("Barangay 714", "Manila", "1380610029", "same name, same municipality"),  # in Malate (SubMun)
        ("Balacayon", "Pigkawayan", "1999905001", "municipality renamed or created, same name"),
        # Two same-named barangays in one municipality, told apart by their exact names
        ("Pagatin", "Shariff Saydona Mustapha", "1908821012", "exact same name, still unmatched"),
        ("Pagatin (Pagatin I)", "Shariff Saydona Mustapha", "1908821013",
         "exact same name, still unmatched"),
    ],
)  # fmt: skip
def test_every_matching_rule(shapes, result, name, town, code, reason):
    assert result.codes[shape(shapes, name, town)] == (code, reason)


def test_merged_divided_and_not_barangays(shapes, result):
    mabolo = [shape(shapes, f"Mabolo {n}", "Bacoor") for n in ("I", "II", "III")]
    assert sorted(result.merged["0402103080"]) == sorted(mabolo)
    divided = shape(shapes, "Barangay 176", "Caloocan")
    assert result.divided[divided] == (
        "Barangay 176 (now Barangay 176-A to Barangay 176-F)",
        [f"13801001{n}" for n in range(89, 95)],
    )
    park = shape(shapes, "Pasonanca Natural Park under Jurisdiction of Zamboanga City", "Zamboanga")
    assert park in result.not_barangays
    assert shape(shapes, "Kawit Occidental", "Sultan Naga Dimaporo") in result.unmatched


def test_counts_and_no_code_given_twice(result):
    assert result.reasons() == {
        "same code": 36_633,
        "PSA correspondence or transfer": 4_062,
        "same name, same municipality": 1_207,
        "municipality renamed or created, same name": 60,
        "merged (old shapes joined)": 45,
        "not a barangay": 21,
        "unmatched": 9,
        "same code, similar spelling (review)": 5,
        "exact same name, still unmatched": 5,
        "divided (one shape for its parts)": 1,
    }
    assert len(result.no_shape) == 14
    codes = [code for code, _ in result.codes.values()]
    assert len(set(codes)) == len(codes)
