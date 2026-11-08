"""Look at one project in the latest ledger snapshot, to check it by hand (A1 step 9):

    uv run --package ghostwatch-pipeline python -m ghostwatch_pipeline.ledger.inspect 24MC0100

Prints the project's key fields, every component with where it is placed and how, its bidders,
and every red flag. PSA codes are shown with their names.
"""

import argparse
from pathlib import Path

import duckdb

from ghostwatch_pipeline.ledger.placenames import PlaceNames
from ghostwatch_pipeline.paths import PSGC_DATAFILE, SNAPSHOTS
from ghostwatch_pipeline.places.psgc import read_psgc


def latest_snapshot(snapshots: Path = SNAPSHOTS) -> Path:
    numbered = [p for p in snapshots.glob("v*") if p.is_dir() and p.name[1:].isdigit()]
    if not numbered:
        raise SystemExit(
            f"no snapshot in {snapshots}: build one with python -m ghostwatch_pipeline.ledger"
        )
    return max(numbered, key=lambda p: int(p.name[1:]))


def describe(contract_id: str, folder: Path, names: PlaceNames) -> str:
    con = duckdb.connect()

    def rows(table: str, order: str) -> list[dict]:
        cursor = con.execute(
            f"select * from '{(folder / f'{table}.parquet').as_posix()}' "
            f"where contract_id = ? order by {order}",
            [contract_id],
        )
        columns = [d[0] for d in cursor.description]
        return [dict(zip(columns, r, strict=True)) for r in cursor.fetchall()]

    def place(code: str | None) -> str:
        if code is None:
            return "—"
        return f"{names.places[code].name} ({code})" if code in names.places else code

    projects = rows("projects", "contract_id")
    if not projects:
        return f"{contract_id} is not in snapshot {folder.name}."
    p = projects[0]
    out = [
        f"{p['contract_id']} · snapshot {folder.name}",
        f"  description        {p['description']}",
        f"  category · status  {p['category']} · {p['status']}",
        f"  abc · award_amount {p['abc']} · {p['award_amount']}",
        f"  contractor_raw     {p['contractor_raw']}",
        f"  handling office    {p['office_region']} · {p['office']}  (never the location)",
        f"  location_method    {p['location_method']}",
        f"  regions            {', '.join(place(c) for c in p['regions']) or '—'}",
        f"  provinces          {', '.join(place(c) for c in p['provinces']) or '—'}",
        "",
    ]
    components = rows("components", "position")
    out.append(f"Components ({len(components)})")
    for c in components:
        coordinates = "—" if c["latitude"] is None else f"{c['latitude']}, {c['longitude']}"
        water = f" · in the water, {c['water_m']} m from land" if c["water_m"] is not None else ""
        out += [
            f"  {c['position']}. {c['description']}",
            f"     components[].province / .region  {c['province_label']} / {c['region_label']}",
            f"     components[].coordinates         {coordinates}",
            f"     placed at {c['placed_level'] or 'nowhere'} by {c['placed_by'] or '—'}{water}",
            f"       barangay      {place(c['psgc_barangay'])}",
            f"       city or mun.  {place(c['psgc_municipality'])}",
            f"       province      {place(c['psgc_province'])}",
            f"       region        {place(c['psgc_region'])}",
        ]
    bidders = rows("bidders", "position")
    out += ["", f"Bidders ({len(bidders)})"]
    for b in bidders:
        mark = "winner" if b["is_winner"] else "      "
        out.append(f"  {b['position']}. {mark}  {b['bidder_name']}  pcab_id {b['pcab_id']}")
    flags = p["red_flags"]
    out += ["", f"Red flags ({len(flags)})"]
    for f in flags:
        where = f"component {f['component']}" if f["component"] is not None else "project"
        detail = " → ".join(str(x) for x in (f["value"], f["found"]) if x is not None)
        out.append(f"  {f['code']:<26} {where:<12} {f['field']}  {detail}")
    if not flags:
        out.append("  none")
    return "\n".join(out)


def main() -> None:
    parser = argparse.ArgumentParser(description="Look at one project in the ledger.")
    parser.add_argument("contract_id", nargs="+", help="one or more contract IDs, e.g. 24MC0100")
    parser.add_argument("--snapshot", help="a snapshot folder name, e.g. v1 (default: the latest)")
    args = parser.parse_args()
    folder = SNAPSHOTS / args.snapshot if args.snapshot else latest_snapshot()
    names = PlaceNames.from_psgc(read_psgc(PSGC_DATAFILE))
    for contract_id in args.contract_id:
        print(describe(contract_id.strip().upper(), folder, names))
        print()


if __name__ == "__main__":
    main()
