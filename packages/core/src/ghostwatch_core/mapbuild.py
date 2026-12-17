"""Fold published projects into the map's files, rewriting only the pieces they touch. The pieces
are the manifest, `ids.txt`, the two point files, and for each changed
project its file of 500 in `details/` and `source-records/` and its part of `descriptions/`.
The place files and the outlines are never rewritten: they hold no project counts.

`apply` is a pure function of the current files, which it reads through `read`, and the changes;
it returns the files that changed. It does what the web app's `withPublished` does when it merges
published projects over the files on load, so the map is the same either way.
"""

import gzip
import json
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import numpy as np

from ghostwatch_core import mapformat as fmt


@dataclass(frozen=True)
class Change:
    """A project to fold in: its place in the files, its published entry (the card record, its
    row of the projects table, its sites with PSA codes), and DPWH's answer as received."""

    contract_id: str
    position: int
    entry: dict
    record: str | None = None


def _lines(raw: bytes) -> list[str]:
    return raw.decode("utf-8").splitlines()


def _index(places: list[dict]) -> dict[str, int]:
    return {p["psgc"]: k for k, p in enumerate(places) if p.get("psgc")}


def _new_sites(
    entry: dict,
    index: int,
    regions: dict[str, int],
    provinces: dict[str, int],
    towns: dict[str, int],
    barangays: dict[str, int],
    place_list: dict,
) -> dict[str, np.ndarray]:
    """One project's site rows, with places looked up by PSA code as the web app does."""
    rows: dict[str, list] = {name: [] for name, _ in fmt.SITE_COLUMNS}

    def at(lookup: dict[str, int], code: str | None, missing: int) -> int:
        return lookup.get(code, missing) if code else missing

    for site in entry["sites"]:
        pinned = site["lng"] is not None and site["lat"] is not None
        rows["lng"].append(site["lng"] if pinned else np.nan)
        rows["lat"].append(site["lat"] if pinned else np.nan)
        rows["project"].append(index)
        town = at(towns, site["municipality"], fmt.NO_MUNICIPALITY)
        rows["barangay"].append(at(barangays, site["barangay"], fmt.NO_BARANGAY))
        rows["municipality"].append(town)
        if town != fmt.NO_MUNICIPALITY:
            # Under the province and region the places list it in, so area counts nest.
            province = place_list["municipalities"][town]["province"]
            rows["province"].append(province)
            rows["region"].append(place_list["provinces"][province].get("region", fmt.NO_REGION))
        else:
            rows["province"].append(at(provinces, site["province"], fmt.NO_PROVINCE))
            rows["region"].append(at(regions, site["region"], fmt.NO_REGION))
        rows["water"].append(site["water"] if pinned else fmt.NO_PIN)
    return {name: np.array(values) for name, values in rows.items()}


def apply(read: Callable[[str], bytes], changes: list[Change]) -> dict[str, bytes]:
    """The files that change when `changes` are folded into the current files, by path.

    A change at an existing position replaces that project; one at the end of the files adds a
    project. Positions must leave no gap."""
    if not changes:
        return {}
    manifest = json.loads(read("manifest.json"))
    ids = _lines(read("ids.txt"))
    by_position: dict[int, Change] = {}
    for change in changes:
        if change.position in by_position:
            raise ValueError(f"position {change.position} is given to two projects")
        if change.position < len(ids) and ids[change.position] != change.contract_id:
            raise ValueError(
                f"position {change.position} holds {ids[change.position]}, not {change.contract_id}"
            )
        by_position[change.position] = change
    count = max(len(ids), max(by_position) + 1)
    if set(range(len(ids), count)) - set(by_position):
        raise ValueError("the new projects leave a gap after the files' last position")
    ids += [by_position[i].contract_id for i in range(len(ids), count)]
    if len(set(ids)) != len(ids):
        raise ValueError("a contract ID would appear twice in the files")

    out: dict[str, bytes] = {"ids.txt": "".join(i + "\n" for i in ids).encode()}
    lookups = manifest["lookups"]
    # A project processed today can carry a red flag the files were built without: the newer
    # codes join the list in their own order, so each keeps its place as its bit.
    lookups["red_flags"] += fmt.RED_FLAGS[len(lookups["red_flags"]) :]

    # The projects table.
    old = fmt.decode_table(read("projects.bin"), manifest, "projects")
    projects = {}
    for name, values in old.items():
        grown = np.zeros(count, values.dtype)
        grown[: len(values)] = values
        projects[name] = grown
    other = max(0, lookups["category_groups"].index("Other"))
    for i, change in by_position.items():
        row = change.entry["row"]
        projects["award"][i] = np.nan if row["award"] is None else row["award"]
        bits = 0
        for code in row["red_flags"]:
            if code in lookups["red_flags"]:
                bits |= 1 << lookups["red_flags"].index(code)
        projects["red_flags"][i] = bits
        projects["band"][i] = 1 if bits else 0  # from the red flags, as the web app reads it
        group = row["category_group"]
        projects["category_group"][i] = (
            lookups["category_groups"].index(group)
            if group in lookups["category_groups"]
            else other
        )
        status = row["status"]
        projects["status"][i] = (
            lookups["statuses"].index(status) if status in lookups["statuses"] else 0
        )

    # The sites table, in project order: a changed project's sites replace its old ones.
    places = json.loads(read("places.json"))
    barangay_list = json.loads(read("barangays.json"))
    regions, provinces = _index(places["regions"]), _index(places["provinces"])
    towns, barangays = _index(places["municipalities"]), _index(barangay_list)
    old_count = len(old["award"])
    current = fmt.decode_table(read("sites.bin"), manifest, "sites")
    start = np.searchsorted(current["project"], np.arange(old_count + 1))
    pieces: dict[str, list[np.ndarray]] = {name: [] for name, _ in fmt.SITE_COLUMNS}
    for i in range(count):
        if i in by_position:
            rows = _new_sites(by_position[i].entry, i, regions, provinces, towns, barangays, places)
        elif i < old_count:
            rows = {n: c[start[i] : start[i + 1]] for n, c in current.items()}
        else:
            continue
        for name, values in rows.items():
            pieces[name].append(values)
    sites = {
        name: (np.concatenate(parts) if parts else np.zeros(0)).astype(dtype)
        for (name, dtype), parts in zip(fmt.SITE_COLUMNS, pieces.values(), strict=True)
    }
    total = len(sites["project"])
    pinned = np.zeros(count, bool)
    pinned[sites["project"][sites["water"] != fmt.NO_PIN]] = True
    manifest["counts"] = {
        "projects": count,
        "sites": total,
        "mapped": int(pinned.sum()),
        "unmapped": count - int(pinned.sum()),
    }
    manifest["descriptions"] = fmt.description_files(count)
    for table, columns in (("projects", projects), ("sites", sites)):
        manifest[table], out[f"{table}.bin"] = fmt.table_file(
            table, columns, count if table == "projects" else total
        )

    # The files of 500 and the descriptions' parts that hold a changed project.
    size = manifest["chunk_size"]
    has_sources = "source_records" in manifest
    for chunk in sorted({i // size for i in by_position}):
        name = f"details/{chunk:04d}.json"
        records = _read_list(read, name)
        _put(records, by_position, chunk * size, size, lambda c: c.entry["record"])
        out[name] = fmt._dumps(records).encode()
        if has_sources:
            name = f"{manifest['source_records']}/{chunk:04d}.json.gz"
            held = _read_list(read, name, gzipped=True)
            _put(held, by_position, chunk * size, size, lambda c: json.loads(c.record or "null"))
            text = json.dumps(held, ensure_ascii=False, separators=(",", ":"))
            out[name] = gzip.compress(text.encode(), 9, mtime=0)
    per = fmt.DESCRIPTION_PART_LINES
    for part in sorted({i // per for i in by_position}):
        name = f"descriptions/{part:04d}.txt"
        lines = _lines(read(name)) if part * per < old_count else []
        lines = [line + "\n" for line in lines]
        _put(
            lines,
            by_position,
            part * per,
            per,
            lambda c: fmt._one_line(c.entry["record"].get("description")) + "\n",
        )
        out[name] = "".join(lines).encode()
    out["manifest.json"] = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode()
    return out


def _read_list(read: Callable[[str], bytes], name: str, gzipped: bool = False) -> list:
    """A file of 500 records, or an empty list for one that does not exist yet."""
    try:
        raw = read(name)
    except FileNotFoundError:
        return []
    return json.loads(gzip.decompress(raw) if gzipped else raw)


def _put(
    held: list,
    by_position: dict[int, Change],
    first: int,
    size: int,
    value: Callable[[Change], Any],
) -> None:
    """Set each changed project of the slot [first, first + size) in `held`, growing it to fit."""
    for i, change in by_position.items():
        if first <= i < first + size:
            while len(held) <= i - first:
                held.append(None)
            held[i - first] = value(change)


def point_rows(out: dict[str, bytes], changes: list[Change]) -> tuple[list[dict], list[dict]]:
    """What `apply` worked out for the changed projects, as rows of the `projects` and
    `project_sites` tables: the values the point files hold, so a build from the table alone
    could write them again."""
    manifest = json.loads(out["manifest.json"])
    projects = fmt.decode_table(out["projects.bin"], manifest, "projects")
    sites = fmt.decode_table(out["sites.bin"], manifest, "sites")

    def number(value: float) -> float | None:
        return None if np.isnan(value) else float(value)

    project_rows, site_rows = [], []
    for change in sorted(changes, key=lambda c: c.position):
        i = change.position
        project_rows.append(
            {
                "contract_id": change.contract_id,
                "award": number(projects["award"][i]),
                "red_flags": int(projects["red_flags"][i]),
                "band": int(projects["band"][i]),
                "category_group": int(projects["category_group"][i]),
                "project_status": int(projects["status"][i]),
            }
        )
        rows = np.flatnonzero(sites["project"] == i)
        for within, row in enumerate(rows):
            site_rows.append(
                {
                    "contract_id": change.contract_id,
                    "position": within,
                    "longitude": number(sites["lng"][row]),
                    "latitude": number(sites["lat"][row]),
                    "barangay": int(sites["barangay"][row]),
                    "municipality": int(sites["municipality"][row]),
                    "province": int(sites["province"][row]),
                    "region": int(sites["region"][row]),
                    "water": int(sites["water"][row]),
                }
            )
    return project_rows, site_rows
