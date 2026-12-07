"""A project's position in the map's files is fixed when it is first given (spec A19, 7a)."""

import json

import pytest
from ghostwatch_pipeline.paths import HF_SNAPSHOT, SNAPSHOTS
from ghostwatch_pipeline.publish import export


def test_with_no_earlier_order_projects_go_by_contract_id():
    assert export.project_order(["B", "A", "C"], None) == ["A", "B", "C"]


def test_a_project_keeps_its_position_and_a_new_one_goes_at_the_end():
    earlier = ["C", "A", "D"]
    assert export.project_order(["A", "B", "C", "D", "E"], earlier) == ["C", "A", "D", "B", "E"]


def test_a_project_the_ledger_no_longer_has_is_refused():
    with pytest.raises(ValueError, match="1 projects in the earlier files are not in the ledger"):
        export.project_order(["A", "C"], ["A", "B", "C"])


def test_an_id_twice_in_the_earlier_order_is_refused():
    with pytest.raises(ValueError, match="twice"):
        export.project_order(["A"], ["A", "A"])


numbered = [p for p in SNAPSHOTS.glob("v*") if p.is_dir() and p.name[1:].isdigit()]
LEDGER = max(numbered, key=lambda p: int(p.name[1:]), default=None)


@pytest.mark.skipif(
    LEDGER is None or not HF_SNAPSHOT.exists(), reason="real data not on this computer"
)
def test_source_records_come_in_the_order_given_not_contract_id_order():
    ids = ["24MC0100", "15AD0157", "24A00682"]
    texts = list(export.source_records(HF_SNAPSHOT, LEDGER, ids)())
    assert [json.loads(t)["contractId"] for t in texts] == ids
