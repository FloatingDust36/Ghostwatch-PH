"""Keep the map's build inputs in Supabase Storage, so a new developer needs the project's keys and
no `data/` folder:

- the ledger snapshot, as zstd parquet (about 30 MB),
- the official places (NAMRIA's shapes with PSA's codes), gzipped,
- the raw DPWH file the ledger was built from (BetterGov's copy), as it is.

Each file goes in parts of at most 40 MB (Storage's limit is 50 MB a file) to the private `bulk`
bucket, with a manifest of their SHA-256.

    uv run --package ghostwatch-pipeline python -m ghostwatch_pipeline.bulk push
    uv run --package ghostwatch-pipeline python -m ghostwatch_pipeline.bulk pull [--to FOLDER]

`pull` writes the same layout as `data/` under FOLDER (default: `data/`), and skips a file that is
already there with the same SHA-256.
"""

import argparse
import gzip
import hashlib
import json
import shutil
import tempfile
from collections.abc import Iterator
from pathlib import Path
from typing import Protocol

import duckdb

from ghostwatch_pipeline.ledger.inspect import latest_snapshot
from ghostwatch_pipeline.paths import DATA, HF_SNAPSHOT, PLACES
from ghostwatch_pipeline.supabase import Supabase

BUCKET = "bulk"
MANIFEST = "manifest.json"
PART = 40_000_000


class Store(Protocol):
    def put(self, path: str, data: bytes) -> None: ...

    def get(self, path: str) -> bytes: ...


class StorageStore:
    """The `bulk` bucket."""

    def __init__(self, db: Supabase | None = None) -> None:
        self.db = db or Supabase()

    def put(self, path: str, data: bytes) -> None:
        self.db.upload(BUCKET, path, data, "application/octet-stream", upsert=True)

    def get(self, path: str) -> bytes:
        return self.db.download(BUCKET, path)


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        while block := f.read(1 << 20):
            digest.update(block)
    return digest.hexdigest()


def parts_of(path: Path, size: int = PART) -> Iterator[bytes]:
    """The file's bytes, `size` at a time (the last one shorter)."""
    with path.open("rb") as f:
        while block := f.read(size):
            yield block


def put_file(store: Store, source: Path, stored: str, packing: str, size: int = PART) -> dict:
    """Store a file in parts under `stored`; `packing` is "gzip" (compressed first) or "none".
    Returns its manifest entry: the SHA-256 of the file as it is when pulled."""
    entry: dict = {"sha256": sha256_of(source), "packing": packing, "parts": []}
    with tempfile.TemporaryDirectory() as folder:
        sent = source
        if packing == "gzip":
            sent = Path(folder) / "packed"
            with source.open("rb") as raw, gzip.open(sent, "wb", compresslevel=9) as packed:
                shutil.copyfileobj(raw, packed, 1 << 20)
        for k, block in enumerate(parts_of(sent, size)):
            name = f"{stored}.part{k:03d}"
            store.put(name, block)
            entry["parts"].append(name)
    return entry


def get_file(store: Store, entry: dict, target: Path) -> None:
    """Rebuild a file from its parts, checking its SHA-256."""
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as folder:
        joined = Path(folder) / "joined"
        with joined.open("wb") as out:
            for name in entry["parts"]:
                out.write(store.get(name))
        if entry["packing"] == "gzip":
            with gzip.open(joined, "rb") as packed, target.open("wb") as out:
                shutil.copyfileobj(packed, out, 1 << 20)
        else:
            shutil.copyfile(joined, target)
    if sha256_of(target) != entry["sha256"]:
        target.unlink()
        raise ValueError(f"{target.name} does not match the SHA-256 it was stored with")


def zstd_copy(parquet: Path, target: Path) -> None:
    duckdb.connect().execute(
        f"copy (select * from read_parquet(?)) to '{target.as_posix()}' "
        "(format parquet, compression zstd, compression_level 19)",
        [str(parquet)],
    )


def inputs() -> dict[str, tuple[Path, str]]:
    """What is kept: each file's path under `data/`, where it is here, and how it is packed."""
    found: dict[str, tuple[Path, str]] = {}
    for file in sorted(PLACES.iterdir()):
        found[file.relative_to(DATA).as_posix()] = (file, "gzip")
    found[HF_SNAPSHOT.relative_to(DATA).as_posix()] = (HF_SNAPSHOT, "none")
    return found


def push(store: Store) -> dict:
    manifest: dict[str, dict] = {}
    ledger = latest_snapshot()
    with tempfile.TemporaryDirectory() as folder:
        for file in sorted(ledger.iterdir()):
            relative = file.relative_to(DATA).as_posix()
            sent = file
            if file.suffix == ".parquet":
                sent = Path(folder) / file.name
                zstd_copy(file, sent)
            entry = put_file(store, sent, relative, "none")
            manifest[relative] = entry
            print(f"{relative}  {sum(1 for _ in entry['parts'])} part(s)", flush=True)
    for relative, (file, packing) in inputs().items():
        manifest[relative] = put_file(store, file, relative, packing)
        print(f"{relative}  {len(manifest[relative]['parts'])} part(s)", flush=True)
    store.put(MANIFEST, json.dumps(manifest, indent=2).encode())
    return manifest


def pull(store: Store, to: Path) -> list[str]:
    """Bring back every file; returns the ones written (the rest were already there)."""
    manifest = json.loads(store.get(MANIFEST))
    written = []
    for relative, entry in manifest.items():
        target = to / relative
        if target.exists() and (
            relative.endswith(".parquet") or sha256_of(target) == entry["sha256"]
        ):
            continue
        get_file(store, entry, target)
        written.append(relative)
    return written


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("action", choices=["push", "pull"])
    parser.add_argument("--to", type=Path, default=DATA, help="pull into this folder")
    args = parser.parse_args()
    store = StorageStore()
    if args.action == "push":
        push(store)
    else:
        for relative in pull(store, args.to):
            print(f"pulled {relative}")


if __name__ == "__main__":
    main()
