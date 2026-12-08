"""Folding a project into the latest published files, on real data (A19, acceptance 5a): a project
folded in as the entry its own record makes changes none of the point files, so the places by PSA
code come back as the same indexes. Run `python -m ghostwatch_pipeline.publish` first."""

import json

import pytest
from ghostwatch_core.ledger.record import published_entry
from ghostwatch_core.mapbuild import Change, apply
from ghostwatch_pipeline.paths import PUBLIC, SNAPSHOTS

numbered = [p for p in SNAPSHOTS.glob("v*") if p.is_dir() and p.name[1:].isdigit()]
LEDGER = max(numbered, key=lambda p: int(p.name[1:]), default=None)
OUT = PUBLIC / LEDGER.name if LEDGER else None
pytestmark = pytest.mark.skipif(
    OUT is None or not (OUT / "manifest.json").exists(), reason="latest snapshot not published"
)


def test_a_project_folded_in_as_itself_changes_nothing():
    ids = (OUT / "ids.txt").read_text(encoding="utf-8").splitlines()
    changes = []
    for position in [0, 1, 499, 500, 17_321, 120_000, 248_420]:
        chunk = json.loads((OUT / "details" / f"{position // 500:04d}.json").read_text("utf-8"))
        record = chunk[position % 500]
        assert record["contract_id"] == ids[position]
        changes.append(Change(ids[position], position, published_entry(record)))
    out = apply(lambda name: (OUT / name).read_bytes(), changes)
    for name in ("projects.bin", "sites.bin"):
        assert out[name] == (OUT / name).read_bytes(), name
    assert out["ids.txt"] == (OUT / "ids.txt").read_bytes()
    for name in out:
        if name.startswith("details/"):
            assert json.loads(out[name]) == json.loads((OUT / name).read_text("utf-8"))
    counts = json.loads(out["manifest.json"])["counts"]
    assert counts == json.loads((OUT / "manifest.json").read_text("utf-8"))["counts"]
