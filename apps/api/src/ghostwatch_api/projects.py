"""The projects, as the public map publishes them (docs/public-data.md): where each site is, and each
project's ID, description, category, and status. The API reads these files to suggest which
project a report is about; it never changes them.

GHOSTWATCH_DATA points at the published folder (a local path, or the https address the web app
reads them from). By default, the newest data/public/vN in the repo.
"""

import json
import os
import re
from dataclasses import dataclass
from functools import cache
from pathlib import Path

import httpx
import numpy as np

from ghostwatch_api.settings import ROOT

FORMAT_VERSION = 4


@dataclass(frozen=True)
class Projects:
    ids: list[str]
    descriptions: list[str]
    category_groups: list[str]  # per project, by name
    statuses: list[str]  # per project, by name
    site_lng: np.ndarray  # float32, NaN where a site has no map point
    site_lat: np.ndarray
    site_project: np.ndarray  # uint32: the project index of each site
    index: dict[str, int]  # contract ID -> project index


def data_source() -> str:
    configured = os.environ.get("GHOSTWATCH_DATA")
    if configured:
        return configured.rstrip("/")
    published = ROOT / "data" / "public"
    versions = sorted(
        (p for p in published.glob("v*") if re.fullmatch(r"v\d+", p.name)),
        key=lambda p: int(p.name[1:]),
    )
    if not versions:
        raise FileNotFoundError("No published data in data/public (run the publish step).")
    return str(versions[-1])


def read_data(source: str, name: str) -> bytes:
    if source.startswith(("https://", "http://")):
        response = httpx.get(f"{source}/{name}", timeout=60)
        response.raise_for_status()
        return response.content
    return (Path(source) / name).read_bytes()


def _columns(raw: bytes, table: dict, rows: int) -> dict[str, np.ndarray]:
    return {
        c["name"]: np.frombuffer(
            raw, dtype=np.dtype(c["type"]).newbyteorder("<"), count=rows, offset=c["offset"]
        )
        for c in table["columns"]
    }


@cache
def projects() -> Projects:
    """Loaded once, on first use (a few seconds; about 100 MB in memory)."""
    source = data_source()
    manifest = json.loads(read_data(source, "manifest.json"))
    if manifest["format_version"] != FORMAT_VERSION:
        raise ValueError(
            f"The API reads data format {FORMAT_VERSION}, not {manifest['format_version']}."
        )
    counts, lookups = manifest["counts"], manifest["lookups"]
    project_cols = _columns(
        read_data(source, manifest["projects"]["file"]), manifest["projects"], counts["projects"]
    )
    site_cols = _columns(
        read_data(source, manifest["sites"]["file"]), manifest["sites"], counts["sites"]
    )
    ids = read_data(source, "ids.txt").decode("utf-8").splitlines()
    # In parts listed by the manifest; one descriptions.txt in folders published before ADR 0032.
    parts = manifest.get("descriptions", ["descriptions.txt"])
    descriptions = b"".join(read_data(source, p) for p in parts).decode("utf-8").splitlines()
    return Projects(
        ids=ids,
        descriptions=descriptions,
        category_groups=[lookups["category_groups"][g] for g in project_cols["category_group"]],
        statuses=[lookups["statuses"][s] for s in project_cols["status"]],
        site_lng=site_cols["lng"],
        site_lat=site_cols["lat"],
        site_project=site_cols["project"],
        index={contract: i for i, contract in enumerate(ids)},
    )
