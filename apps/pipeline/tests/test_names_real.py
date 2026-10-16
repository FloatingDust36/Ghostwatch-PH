"""Fictional contractor names never match a real contractor. Needs the real snapshot locally."""

import re

import duckdb
import numpy as np
import pytest
from ghostwatch_pipeline.mock import names
from ghostwatch_pipeline.paths import HF_SNAPSHOT


def normalize(name: str) -> str:
    name = re.sub(r"\s*\(\d+\)\s*$", "", name)  # drop the trailing "(id)"
    return re.sub(r"[^A-Z0-9]", "", name.upper())


@pytest.mark.skipif(not HF_SNAPSHOT.exists(), reason="real snapshot not downloaded")
def test_no_fictional_name_matches_a_real_contractor():
    rows = duckdb.sql(
        f"select distinct contractor from read_parquet('{HF_SNAPSHOT.as_posix()}') "
        "where contractor is not null"
    ).fetchall()
    real = {normalize(r[0]) for r in rows}
    fictional = names.contractors(10_000, np.random.default_rng(1))
    clashes = [n for n, _ in fictional if normalize(n) in real]
    assert clashes == []
