"""The A1 spec's acceptance criteria, checked against the latest ledger snapshot (A1 step 9).

Reads data/snapshots/vN/ as written by `python -m ghostwatch_pipeline.ledger`; skipped when there is
no snapshot. Criteria checked elsewhere: 11 (descriptions never read: test_ledger_sites), 18
(byte-identical rebuilds) and 21 (build time) in test_ledger_build, 20 (small fixtures) throughout.
"""

import json

import duckdb
import pytest
from ghostwatch_core.ledger.raw import sha256_of
from ghostwatch_pipeline.paths import HF_SNAPSHOT, SNAPSHOTS

numbered = sorted(
    (p for p in SNAPSHOTS.glob("v*") if p.is_dir() and p.name[1:].isdigit()),
    key=lambda p: int(p.name[1:]),
)
pytestmark = pytest.mark.skipif(not numbered, reason="no ledger snapshot built")
FOLDER = numbered[-1] if numbered else None


@pytest.fixture(scope="module")
def con():
    con = duckdb.connect()
    for table in ("projects", "bidders", "components"):
        con.execute(
            f"create view {table} as select * from '{(FOLDER / f'{table}.parquet').as_posix()}'"
        )
    return con


def one(con, sql, *params):
    return con.execute(sql, list(params)).fetchone()[0]


def flags(con, contract_id, code=None, field=None):
    (red_flags,) = con.execute(
        "select red_flags from projects where contract_id = ?", [contract_id]
    ).fetchone()
    return [
        f
        for f in red_flags
        if (code is None or f["code"] == code) and (field is None or f["field"] == field)
    ]


def test_ledger_correctness(con):
    assert one(con, "select count(*) from projects") == 248_421  # 1, 2
    assert one(con, "select count(distinct contract_id) from projects") == 248_421
    assert (
        one(con, "select count(*) from projects where category = 'Flood Control and Drainage'")
        == 33_866
    )  # 3
    columns = {r[0] for r in con.execute("describe projects").fetchall()}
    for excluded in ("amount_paid", "verified", "is_verified_by_dpwh", "is_verified_by_public",
                     "latitude_1", "longitude_1", "infra_type_1", "coordinates"):  # fmt: skip
        assert excluded not in columns  # 4
    orphans = one(
        con,
        "select count(*) from (select contract_id from bidders union all select contract_id "
        "from components) where contract_id not in (select contract_id from projects)",
    )
    assert orphans == 0  # 5
    share = one(con, "select count(pcab_id) / count(*) from bidders")
    assert share >= 0.97  # 6


def test_location(con):
    assert one(con, "select count(*) from components") == 284_202  # 7
    assert one(con, "select count(*) from components where contract_id = '24I00011'") == 3
    changed = one(
        con,
        f"""
        select count(*) from (
            select contractId, generate_subscripts(components, 1) as position,
                   unnest(components).coordinates as k
            from '{HF_SNAPSHOT.as_posix()}'
        ) r join components c on c.contract_id = r.contractId and c.position = r.position
        where c.latitude is distinct from r.k.latitude or c.longitude is distinct from r.k.longitude
        """,
    )
    assert changed == 0  # 8
    placed_by = dict(
        con.execute(
            "select coalesce(placed_by, 'nowhere'), count(*) from components group by 1"
        ).fetchall()
    )
    assert placed_by == {  # 9, 10
        "coordinates": 249_410,
        "municipal_waters": 2_209,
        "labels": 32_505 + 64,  # no coordinates, and far offshore (ADR 0024)
        "nowhere": 14,
    }
    far = one(con, "select max(water_m) from components where contract_id = '22FC0015'")
    assert 275_000 < far < 285_000
    # Far offshore counts at its own labels (ADR 0024): Camarines Norte, Region V
    assert con.execute(
        "select regions, provinces, location_method from projects where contract_id = '22FC0015'"
    ).fetchone() == (["0500000000"], ["0501600000"], "labels")
    # 12: a project is where its components are, never its handling office
    outside = one(
        con,
        """
        select count(*) from (select contract_id, unnest(regions) as region from projects) p
        where not exists (select 1 from components c where c.contract_id = p.contract_id
                          and c.psgc_region = p.region)
        """,
    )
    assert outside == 0
    assert con.execute(
        "select regions, provinces from projects where contract_id = '19C00039'"
    ).fetchone() == (
        ["0300000000"],
        ["0305400000"],
    )  # Region III, Pampanga
    # 13, 14
    assert any(f["value"] == "CAPIZ" and f["found"] == "Cotabato"
               for f in flags(con, "24MC0100", "location_mismatch", "components[].province"))  # fmt: skip
    assert any(f["value"] == "SORSOGON" and f["found"] == "Northern Samar"
               for f in flags(con, "15FL0081", "location_mismatch", "components[].province"))  # fmt: skip
    assert flags(con, "24J00184", "location_mismatch", "components[].region")
    assert not flags(con, "24J00184", "location_mismatch", "components[].province")
    # 15
    none = dict(con.execute("select location_method, count(*) from projects group by 1").fetchall())
    assert none == {"coordinates": 214_708, "labels": 26_922, "none": 6_791}
    no_components = one(
        con,
        "select count(*) from projects where location_method = 'none' and len(regions) = 0 "
        "and list_contains(list_transform(red_flags, f -> f.code), 'no_components')",
    )
    assert no_components == 6_791


def test_red_flag_counts(con):  # 16
    counts = dict(
        con.execute(
            "select f.code, count(*) from (select unnest(red_flags) as f from projects) group by 1"
        ).fetchall()
    )
    assert counts == {
        "no_components": 6_791,
        "no_coordinates": 32_519,
        "far_offshore": 64,
        "province_empty": 17,
        "region_empty": 17,
        "location_mismatch": 5_909,
        "placeholder_date": 632,
        "budget_zero": 7_266,
        "completed_before_start": 6,
        "awarded_before_advertised": 1,
        "award_above_ceiling": 15,
        "near_ceiling": 47_709,
        "few_bidders": 46_848,
        "missing_data": 163_792,
        "no_photos": 6_913,
    }
    assert one(con, "select count(*) from projects where len(red_flags) > 0") == 151_621


def test_provenance_and_the_raw_file(con):
    for table in ("projects", "bidders", "components"):  # 17
        missing = one(
            con,
            f"select count(*) from {table} where source is null or snapshot_id is null "
            "or retrieved_at is null",
        )
        assert missing == 0, table
    manifest = json.loads((FOLDER / "manifest.json").read_text(encoding="utf-8"))
    assert sha256_of(HF_SNAPSHOT) == manifest["raw_sha256"]  # 19: never modified
    for table, entry in manifest["tables"].items():
        assert sha256_of(FOLDER / entry["file"]) == entry["sha256"], table
