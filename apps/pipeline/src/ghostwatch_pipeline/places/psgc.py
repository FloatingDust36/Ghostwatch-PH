"""PSA's Philippine Standard Geographic Code (PSGC): the official place codes and names.

Reads the quarterly publication datafile (the "PSGC" sheet) and the summary of changes (merges,
divisions, renamings, transfers), as downloaded from psa.gov.ph/classification/psgc.
"""

from collections import defaultdict
from pathlib import Path

import openpyxl
from ghostwatch_core.places.psgc import TOWN_LEVELS, Changes, Psgc

__all__ = ["TOWN_LEVELS", "Changes", "Psgc", "read_changes", "read_psgc"]


def read_psgc(path: Path) -> Psgc:
    rows = openpyxl.load_workbook(path, read_only=True)["PSGC"].iter_rows(values_only=True)
    header = next(rows)
    col = {name: k for k, name in enumerate(header)}
    psgc = Psgc(names={}, levels={})
    for row in rows:
        code = row[col["10-digit PSGC"]]
        if not code:
            continue
        code = str(code).strip().zfill(10)
        level = row[col["Geographic Level"]]
        psgc.names[code] = str(row[col["Name"]]).strip()
        psgc.levels[code] = level
        old = row[col["Correspondence Code"]]
        if level == "Bgy" and old:
            psgc.by_old_code[str(old).strip().zfill(9)] = code
    return psgc


def _code(value: object) -> str | None:
    text = str(value or "").strip()
    return text if text.isdigit() and len(text) == 10 else None


def read_changes(path: Path) -> Changes:
    """Barangay changes from PSA's summary of changes, sheet "2001-present-copy".

    A merge lists the new barangay once, then one old barangay per row below it. A division
    lists each new barangay, naming the divided one on its first row only.
    """
    sheet = openpyxl.load_workbook(path, read_only=True)["2001-present-copy"]
    changes = Changes()
    merging: str | None = None
    dividing: str | None = None
    divisions: dict[str, list[str]] = defaultdict(list)
    division_names: dict[str, str] = {}
    for row in sheet.iter_rows(values_only=True):
        row = (list(row) + [None] * 7)[:7]
        name, kind, new, old_name, old = row[0], str(row[1] or "").strip(), *row[2:5]
        new, old = _code(new), _code(old)
        if name is None and kind == "" and old:  # a merge's next old barangay
            if merging:
                changes.merges[merging].append(old)
            continue
        merging = None
        if kind != "Division of barangay":
            dividing = None
        if not new:
            continue
        if kind == "Merging of barangays":
            merging = new
            changes.merges[new] = [old] if old else []
        elif kind == "Division of barangay":
            dividing = old or dividing
            if dividing:
                divisions[dividing].append(new)
                if old_name:
                    division_names[dividing] = str(old_name).split(",")[0].strip()
        elif kind == "Newly created barangay" and old:
            changes.carved[new] = old
        elif kind in ("Renaming of barangays", "Correction of name") or (old and old == new):
            changes.renamed[new] = str(name).split(",")[0].removeprefix("Barangay ").strip()
        elif kind.startswith("Transfer") and old and old != new:
            changes.recoded[old] = new
    changes.divisions = {
        old: (division_names.get(old, ""), news) for old, news in divisions.items()
    }
    return changes
