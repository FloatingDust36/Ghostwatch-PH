"""Official places: reading PSA's PSGC and matching NAMRIA's shapes to it (ADR 0016)."""

import openpyxl
import pytest
from ghostwatch_pipeline.places.match import Shape, match, norm
from ghostwatch_pipeline.places.psgc import Changes, Psgc, read_changes, read_psgc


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


def write_book(path, sheet: str, rows: list[list]) -> None:
    book = openpyxl.Workbook()
    book.active.title = sheet
    for row in rows:
        book.active.append(row)
    book.save(path)


def test_reads_the_psgc_and_its_hierarchy(tmp_path):
    rows = [
        ["10-digit PSGC", "Name", "Correspondence Code", "Geographic Level"],
        ["1300000000", "National Capital Region (NCR)", "130000000", "Reg"],
        ["1380600000", "City of Manila", "133900000", "City"],
        ["1380610000", "Malate", "133910000", "SubMun"],
        ["1380610029", "Barangay 714", "133910029", "Bgy"],
        ["0300000000", "Region III (Central Luzon)", "030000000", "Reg"],
        ["0301400000", "Bulacan", "031400000", "Prov"],
        ["0301410000", "City of Malolos", "031410000", "City"],
        ["0301410001", "Anilao", "031410001", "Bgy"],
    ]
    write_book(tmp_path / "psgc.xlsx", "PSGC", rows)
    psgc = read_psgc(tmp_path / "psgc.xlsx")
    assert sorted(psgc.barangays()) == ["0301410001", "1380610029"]
    assert psgc.by_old_code["133910029"] == "1380610029"
    assert psgc.town_of("1380610029") == "1380600000"  # Manila's district -> the city
    assert psgc.town_of("0301410001") == "0301410000"
    assert psgc.province_of("0301410001") == "0301400000"
    assert psgc.province_of("1380610029") is None  # NCR cities are in no province
    assert psgc.region_of("0301410001") == "0300000000"


def test_reads_merges_divisions_and_renamings(tmp_path):
    rows = [
        ["SUMMARY OF CHANGES"],
        ["July - September 2023 Updates"],
        ["Region/Province/Municipal/Bgy. Name", "Unit Type", "New Code", "Mother Unit/Old Name", "Old Code"],
        ["Barangay Mabolo, City of Bacoor, Cavite", "Merging of barangays", "0402103080", "Mabolo I", "0402103011"],
        [None, None, None, "Mabolo II", "0402103037"],
        [None, None, None, "Mabolo III", "0402103038"],
        ["Barangay 176-A, City of Caloocan", "Division of barangay", "1380100189", "Barangay 176, City of Caloocan", "1380100176"],
        ["Barangay 176-B, City of Caloocan", "Division of barangay", "1380100190", None, None],
        ["Barangay Angoyao, City of Marawi", "Newly created barangay", "1903617146", "Patani", "1903617099"],
        ["Barangay Gimiranat East, La Paz, Leyte", "Correction of name", "0803728015", "Gimenarat East", "0803728015"],
        ["Barangay Poblacion, Parang, Sulu", "Transferred barangay", "0906609035", "BARMM", "1906609035"],
    ]  # fmt: skip
    write_book(tmp_path / "changes.xlsx", "2001-present-copy", rows)
    changes = read_changes(tmp_path / "changes.xlsx")
    assert changes.merges == {"0402103080": ["0402103011", "0402103037", "0402103038"]}
    assert changes.divisions == {"1380100176": ("Barangay 176", ["1380100189", "1380100190"])}
    assert changes.carved == {"1903617146": "1903617099"}
    assert changes.renamed == {"0803728015": "Gimiranat East"}
    assert changes.recoded == {"1906609035": "0906609035"}


def tiny_psgc() -> Psgc:
    names = {
        "0300000000": "Region III", "0301400000": "Bulacan", "0301410000": "City of Malolos",
        "0301410001": "Anilao", "0301410002": "Santa Maria", "0301410003": "Cubcubbuot",
        "0400000000": "Region IV-A", "0402103000": "City of Bacoor", "0402103080": "Mabolo",
        "1300000000": "NCR", "1380100000": "City of Caloocan", "1380100189": "Barangay 176-A",
        "1380100190": "Barangay 176-B", "1380600000": "City of Manila", "1380610000": "Malate",
        "1380610029": "Barangay 714", "1900000000": "BARMM", "1999901000": "Pahamuddin",
        "1999901001": "Balacayon", "1999901002": "Buricain", "1999901003": "Lower Baguer",
    }  # fmt: skip
    levels = {code: "Bgy" for code in names}
    for code in ("0300000000", "0400000000", "1300000000", "1900000000"):
        levels[code] = "Reg"
    levels["0301400000"] = "Prov"
    for code in ("0301410000", "0402103000", "1380100000", "1380600000", "1999901000"):
        levels[code] = "City"
    levels["1380610000"] = "SubMun"
    return Psgc(names, levels, by_old_code={"031410002": "0301410002"})


def test_every_matching_rule():
    psgc = tiny_psgc()
    changes = Changes(
        merges={"0402103080": ["0402103011", "0402103037"]},
        divisions={"1380100176": ("Barangay 176", ["1380100189", "1380100190"])},
    )
    shapes = [
        Shape("0301410001", "Anilao", "City of Malolos", "PH0301410"),  # same code
        Shape("0301410002", "Sta. Maria", "City of Malolos", "PH0301410"),  # same code, abbreviated
        Shape("0301410003", "Cubcubboot", "City of Malolos", "PH0301410"),  # similar spelling
        Shape("0402103011", "Mabolo I", "Bacoor City", "PH0402103"),  # merged
        Shape("0402103037", "Mabolo II", "Bacoor City", "PH0402103"),  # merged
        Shape("1307501176", "Barangay 176", "Caloocan City", "PH1307501"),  # divided
        Shape("1303901714", "Barangay 714", "City of Manila", "PH1303901"),  # same name, same town
        Shape("1204701001", "Balacayon", "Special Geographic Area - Pigkawayan", "PH1204799"),
        Shape("1204701002", "Buricain", "Special Geographic Area - Pigkawayan", "PH1204799"),
        Shape("1204701003", "Lower Baguer", "Special Geographic Area - Pigkawayan", "PH1204799"),
        Shape("0931700901", "Watershed Area under Jurisdiction of Zamboanga City", "Zamboanga", "PH0931700"),
        Shape("0102899999", "Nowhere", "Adams", "PH0102801"),  # unmatched
    ]  # fmt: skip
    result = match(shapes, psgc, changes)
    codes = {i: code for i, (code, _) in result.codes.items()}
    assert codes[0] == "0301410001"
    assert codes[1] == "0301410002"
    assert codes[2] == "0301410003" and "similar" in result.codes[2][1]
    assert result.merged == {"0402103080": [3, 4]}
    assert result.divided[5] == ("Barangay 176 (now Barangay 176-A to Barangay 176-B)",
                                 ["1380100189", "1380100190"])  # fmt: skip
    assert codes[6] == "1380610029"
    assert [codes[i] for i in (7, 8, 9)] == ["1999901001", "1999901002", "1999901003"]
    assert result.not_barangays == [10]
    assert result.unmatched == [11]
    assert result.no_shape == []
    assert len(set(codes.values())) == len(codes)  # no code given twice


def test_same_named_barangays_in_one_town_match_by_exact_name():
    names = {"1900000000": "BARMM", "1908837000": "Shariff Saydona Mustapha",
             "1908837011": "Pagatin", "1908837016": "Pagatin (Pagatin I)"}  # fmt: skip
    levels = {"1900000000": "Reg", "1908837000": "Mun", "1908837011": "Bgy", "1908837016": "Bgy"}
    shapes = [
        Shape("1503837016", "Pagatin (Pagatin I)", "Shariff Saydona Mustapha", "PH1503837"),
        Shape("1503837011", "Pagatin", "Shariff Saydona Mustapha", "PH1503837"),
    ]
    result = match(shapes, Psgc(names, levels), Changes())
    assert {i: code for i, (code, _) in result.codes.items()} == {
        0: "1908837016",
        1: "1908837011",
    }
