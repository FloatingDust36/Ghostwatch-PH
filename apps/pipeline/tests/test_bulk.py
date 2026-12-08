"""The build's inputs go to Storage in parts and come back byte for byte (A19, acceptance 5)."""

import json
import random

import duckdb
import pytest
from ghostwatch_pipeline.bulk import MANIFEST, get_file, pull, put_file, zstd_copy


class Memory:
    """A store in memory, standing for the `bulk` bucket."""

    def __init__(self):
        self.files: dict[str, bytes] = {}

    def put(self, path, data):
        self.files[path] = data

    def get(self, path):
        return self.files[path]


def test_a_file_comes_back_from_its_parts_whether_it_was_packed_or_not(tmp_path):
    store = Memory()
    text = tmp_path / "shapes.geojson"
    text.write_bytes(random.Random(1).randbytes(5000))  # gzip cannot shrink it below a part
    for packing in ("gzip", "none"):
        entry = put_file(store, text, f"places/{packing}", packing, size=1000)
        assert len(entry["parts"]) > 1 and all(len(store.files[p]) <= 1000 for p in entry["parts"])
        back = tmp_path / packing / "shapes.geojson"
        get_file(store, entry, back)
        assert back.read_bytes() == text.read_bytes()
    assert sum(len(store.files[p]) for p in entry["parts"]) == text.stat().st_size


def test_a_part_that_changed_is_refused_and_leaves_no_file(tmp_path):
    store = Memory()
    source = tmp_path / "a.bin"
    source.write_bytes(bytes(range(256)) * 20)
    entry = put_file(store, source, "a", "none", size=1000)
    store.files[entry["parts"][1]] = b"x" * len(store.files[entry["parts"][1]])
    with pytest.raises(ValueError, match="SHA-256"):
        get_file(store, entry, tmp_path / "out" / "a.bin")
    assert not (tmp_path / "out" / "a.bin").exists()


def test_pull_writes_what_is_missing_and_skips_what_is_there(tmp_path):
    store = Memory()
    a, b = tmp_path / "a.txt", tmp_path / "b.txt"
    a.write_text("first")
    b.write_text("second")
    manifest = {
        "x/a.txt": put_file(store, a, "x/a.txt", "gzip"),
        "x/b.txt": put_file(store, b, "x/b.txt", "none"),
    }
    store.put(MANIFEST, json.dumps(manifest).encode())
    here = tmp_path / "data"
    (here / "x").mkdir(parents=True)
    (here / "x" / "a.txt").write_text("first")  # already there, the same
    assert pull(store, here) == ["x/b.txt"]
    assert (here / "x" / "b.txt").read_text() == "second"
    (here / "x" / "a.txt").write_text("changed")  # there, but not the stored one
    assert pull(store, here) == ["x/a.txt"]
    assert (here / "x" / "a.txt").read_text() == "first"


def test_the_ledger_is_kept_as_zstd_parquet_with_the_same_rows(tmp_path):
    source = tmp_path / "projects.parquet"
    duckdb.sql(
        f"copy (select range as n, 'p' || range as s from range(1000)) to '{source.as_posix()}'"
    )
    packed = tmp_path / "packed.parquet"
    zstd_copy(source, packed)
    assert duckdb.sql(f"select count(*), sum(n) from '{packed.as_posix()}'").fetchone() == (
        1000,
        499500,
    )
    meta = duckdb.sql(
        f"select distinct compression from parquet_metadata('{packed.as_posix()}')"
    ).fetchall()
    assert meta == [("ZSTD",)]
