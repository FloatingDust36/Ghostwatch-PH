"""The rows loaded into `projects` and `project_sites` from the latest published map files (A19):
each project's position, published values and sites are the files' own. Run
`python -m ghostwatch_pipeline.publish` first."""

from collections import defaultdict

import pytest
from ghostwatch_pipeline.paths import PUBLIC
from ghostwatch_pipeline.projects import project_rows, site_rows

published = [p for p in PUBLIC.glob("v*") if p.name[1:].isdigit() and (p / "ids.txt").exists()]
FOLDER = max(published, key=lambda p: int(p.name[1:]), default=None)
pytestmark = pytest.mark.skipif(FOLDER is None, reason="no published map files")


@pytest.fixture(scope="module")
def rows() -> list[dict]:
    return list(project_rows(FOLDER, defaultdict(lambda: "f"), "2026-10-16T14:53:12+00:00", "now"))


def test_every_project_is_one_published_row_in_its_position(rows):
    ids = (FOLDER / "ids.txt").read_text(encoding="utf-8").splitlines()
    assert [r["contract_id"] for r in rows] == ids
    assert [r["position"] for r in rows] == list(range(len(ids)))
    assert {r["status"] for r in rows} == {"published"}
    assert all(r["published_at"] and r["description"] is not None for r in rows)


def test_a_projects_values_are_the_files(rows):
    row = next(r for r in rows if r["contract_id"] == "24MC0100")
    assert row["red_flags"] != 0 and row["band"] == 1
    clean = next(r for r in rows if r["contract_id"] == "19C00039")
    assert clean["red_flags"] == 0 and clean["band"] == 0


def test_sites_are_numbered_within_their_project():
    sites = list(site_rows(FOLDER))
    mine = [s for s in sites if s["contract_id"] == "24MC0100"]
    assert [s["position"] for s in mine] == list(range(12))
    assert all(s["position"] == 0 for s in sites if s["contract_id"] == "19C00039")
