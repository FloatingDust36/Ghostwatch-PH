"""Folding published projects into the map's files rewrites only the pieces they touch, and the
result is the files a full build of the same projects would give (A19, acceptance 5a)."""

import gzip
import json
from pathlib import Path

import numpy as np
import pytest
from ghostwatch_core import mapformat as fmt
from ghostwatch_core.mapbuild import Change, apply

PLACES = {
    "regions": [{"psgc": "R1"}, {"psgc": "R2"}],
    "provinces": [{"psgc": "P1", "region": 0}, {"psgc": "P2", "region": 1}],
    "municipalities": [
        {"psgc": "M1", "province": 0},
        {"psgc": "M2", "province": 1},
    ],
    "country": {},
}
BARANGAYS = [{"psgc": "B1", "municipality": 0}, {"psgc": "B2", "municipality": 1}]
GROUPS = fmt.CATEGORY_GROUPS


def site(lng, lat, water, barangay="B1", town="M1", province="P1", region="R1"):
    return {
        "lng": lng, "lat": lat, "water": water, "barangay": barangay,
        "municipality": town, "province": province, "region": region,
    }  # fmt: skip


def project(n: int) -> dict:
    """A project as the published entry has it, from its number (the base has many shapes)."""
    flags = [fmt.RED_FLAGS[n % 3]] if n % 2 else []
    sites = [site(120.0 + n / 1000, 14.0, 0)] if n % 5 else []
    if n % 7 == 0:
        sites += [site(None, None, fmt.NO_PIN, town="M2", province="P2", region="R2")]
    contract_id = f"P{n:05d}"
    record = {
        "contract_id": contract_id,
        "description": f"Project   {n}\nof the base",
        "sites": [{} for _ in sites],
        "bidders": [],
        "red_flags": [{"code": c} for c in flags],
        "n": n,
    }
    row = {
        "award": None if n % 11 == 0 else 1000.5 + n,
        "red_flags": flags,
        "band": 1 if flags else 0,
        "category_group": GROUPS[n % len(GROUPS)],
        "status": fmt.STATUSES[n % len(fmt.STATUSES)],
    }
    return {"id": contract_id, "record": record, "row": row, "sites": sites}


def snapshot(projects: list[dict]) -> fmt.Snapshot:
    """The files' content for these projects, as a full build writes it."""
    flat = [(i, s) for i, p in enumerate(projects) for s in p["sites"]]
    nan = np.float32(np.nan)
    codes = {x["psgc"]: k for k, x in enumerate(PLACES["municipalities"])}
    return fmt.Snapshot(
        snapshot_id="v0",
        generated_at="2026-01-01T00:00:00+00:00",
        sources=[],
        regions=["R1", "R2"],
        projects={
            "award": np.array(
                [nan if p["row"]["award"] is None else p["row"]["award"] for p in projects],
                np.float32,
            ),
            "red_flags": np.array(
                [fmt.red_flag_bits(p["row"]["red_flags"]) for p in projects], np.uint32
            ),
            "band": np.array([p["row"]["band"] for p in projects], np.uint8),
            "category_group": np.array(
                [GROUPS.index(p["row"]["category_group"]) for p in projects], np.uint8
            ),
            "status": np.array(
                [fmt.STATUSES.index(p["row"]["status"]) for p in projects], np.uint8
            ),
        },
        sites={
            "lng": np.array([nan if s["lng"] is None else s["lng"] for _, s in flat], np.float32),
            "lat": np.array([nan if s["lat"] is None else s["lat"] for _, s in flat], np.float32),
            "project": np.array([i for i, _ in flat], np.uint32),
            "barangay": np.array([{"B1": 0, "B2": 1}[s["barangay"]] for _, s in flat], np.uint16),
            "municipality": np.array([codes[s["municipality"]] for _, s in flat], np.uint16),
            "province": np.array([{"P1": 0, "P2": 1}[s["province"]] for _, s in flat], np.uint8),
            "region": np.array([{"R1": 0, "R2": 1}[s["region"]] for _, s in flat], np.uint8),
            "water": np.array([s["water"] for _, s in flat], np.uint8),
        },
        records=[p["record"] for p in projects],
        places=PLACES,
        barangays=BARANGAYS,
        source_records=lambda: (
            json.dumps({"as": "received", "n": p["record"]["n"]}) for p in projects
        ),
    )


def folder(tmp: Path, name: str, projects: list[dict]) -> Path:
    fmt.write(snapshot(projects), tmp / name)
    return tmp / name


def files(root: Path) -> dict[str, bytes]:
    return {p.relative_to(root).as_posix(): p.read_bytes() for p in root.rglob("*") if p.is_file()}


@pytest.fixture(autouse=True)
def small_parts(monkeypatch):
    monkeypatch.setattr(fmt, "DESCRIPTION_PART_LINES", 700)  # so the descriptions have 2 parts


def change_of(p: dict, position: int) -> Change:
    entry = {"format": 1, "record": p["record"], "row": p["row"], "sites": p["sites"]}
    return Change(p["id"], position, entry, json.dumps({"as": "received", "n": p["record"]["n"]}))


def build(tmp_path, base_n=1100, replaced=(3, 505), added=2):
    base = [project(n) for n in range(base_n)]
    after = list(base)
    changes = []
    for n in replaced:
        after[n] = project(n + 5000)  # another project's data under the same contract ID
        after[n]["id"] = after[n]["record"]["contract_id"] = base[n]["id"]
        changes.append(change_of(after[n], n))
    for k in range(added):
        after.append(project(base_n + k))
        changes.append(change_of(after[-1], base_n + k))
    return folder(tmp_path, "base", base), folder(tmp_path, "full", after), changes


def read_from(root: Path):
    def read(name: str) -> bytes:
        return (root / name).read_bytes()

    return read


def parsed(name: str, raw: bytes):
    if name.endswith(".json.gz"):
        return json.loads(gzip.decompress(raw))
    return json.loads(raw) if name.endswith(".json") else raw


def test_the_files_equal_a_full_build_and_only_the_touched_pieces_are_rewritten(tmp_path):
    base, full, changes = build(tmp_path)
    out = apply(read_from(base), changes)
    wanted, mine = files(full), files(base)
    # Everything that was rewritten is what a full build writes.
    for name, raw in out.items():
        assert parsed(name, raw) == parsed(name, wanted[name]), name
        if not name.endswith(".gz"):
            assert raw == wanted[name], name
    # Everything that was not rewritten is already what a full build writes.
    for name in set(wanted) - set(out):
        assert mine[name] == wanted[name], name
    # And it is only the pieces the changes touch: project 3 is in file 0, 505 in file 1, the two
    # new ones (1100, 1101) in file 2; descriptions parts 0 (3, 505) and 1 (1100, 1101).
    assert set(out) == {
        "manifest.json", "ids.txt", "projects.bin", "sites.bin",
        "details/0000.json", "details/0001.json", "details/0002.json",
        "source-records/0000.json.gz", "source-records/0001.json.gz", "source-records/0002.json.gz",
        "descriptions/0000.txt", "descriptions/0001.txt",
    }  # fmt: skip


def test_one_change_rewrites_one_file_of_each_kind(tmp_path):
    base, full, changes = build(tmp_path, replaced=(1,), added=0)
    out = apply(read_from(base), changes)
    assert set(out) == {
        "manifest.json", "ids.txt", "projects.bin", "sites.bin", "details/0000.json",
        "source-records/0000.json.gz", "descriptions/0000.txt",
    }  # fmt: skip
    assert out["projects.bin"] == (full / "projects.bin").read_bytes()


def test_building_in_two_steps_gives_the_same_files_as_one(tmp_path):
    base, full, changes = build(tmp_path)
    first = apply(read_from(base), changes[:2])
    held = files(base) | first
    second = apply(lambda name: held[name], changes[2:])
    held |= second
    for name in ("manifest.json", "ids.txt", "projects.bin", "sites.bin", "details/0000.json"):
        assert held[name] == files(full)[name], name


def test_positions_must_hold_the_same_project_or_follow_the_last(tmp_path):
    base, *_ = build(tmp_path, replaced=(), added=1)
    with pytest.raises(ValueError, match="gap"):
        apply(read_from(base), [change_of(project(5000), 1105)])
    with pytest.raises(ValueError, match="holds"):
        apply(read_from(base), [change_of(project(5000), 3)])
    assert apply(read_from(base), []) == {}


def test_the_values_a_build_works_out_come_back_as_table_rows(tmp_path):
    from ghostwatch_core.mapbuild import point_rows

    base, _, changes = build(tmp_path, replaced=(7,), added=1)
    out = apply(read_from(base), changes)
    projects, sites = point_rows(out, changes)
    assert [p["contract_id"] for p in projects] == ["P00007", "P01100"]
    seven = project(7 + 5000)
    assert projects[0]["red_flags"] == fmt.red_flag_bits(seven["row"]["red_flags"])
    assert projects[0]["band"] == 1
    assert [s["contract_id"] for s in sites].count("P00007") == len(seven["sites"])
    assert {s["position"] for s in sites if s["contract_id"] == "P00007"} == set(
        range(len(seven["sites"]))
    )
    assert all(s["water"] in (0, 1, 2, fmt.NO_PIN) for s in sites)
