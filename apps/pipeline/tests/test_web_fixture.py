"""The web app's committed fixture snapshot still matches what the pipeline writes.

If this fails after a format or generator change, regenerate the fixture:
    uv run --package ghostwatch-pipeline python -m ghostwatch_pipeline.mock.fixture
"""

import filecmp

from ghostwatch_pipeline.mock import fixture
from ghostwatch_pipeline.publish import format as fmt


def test_web_fixture_is_up_to_date(tmp_path):
    fresh = tmp_path / "snapshot"
    fmt.write(fixture.build(), fresh)
    committed = fixture.WEB_FIXTURE

    def compare(a, b, relative=""):
        diff = filecmp.dircmp(a, b)
        problems = [f"{relative}{n}" for n in diff.left_only + diff.right_only + diff.diff_files]
        _, mismatch, errors = filecmp.cmpfiles(a, b, diff.common_files, shallow=False)
        problems += [f"{relative}{n}" for n in mismatch + errors]
        for sub in diff.common_dirs:
            problems += compare(a / sub, b / sub, f"{relative}{sub}/")
        return problems

    assert committed.exists(), "fixture missing; regenerate it (see module docstring)"
    assert compare(fresh, committed) == [], "fixture is stale; regenerate it"
