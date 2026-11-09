"""Fetching documents politely (ADR 0003, hard rule 1): an honest User-Agent, at most one request
every 2 seconds, a few retries with growing waits on temporary errors, and a full stop on anything
that looks like a refusal. Each file is kept with a note of where and when it came from
(hard rule 4) and never committed (hard rule 5)."""

import hashlib
import json
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

import httpx

from ghostwatch_pipeline.documents.sources import ALLOWED_HOST, Document

USER_AGENT = "GhostWatchPH/0.1 (student research project; reads public DPWH contract documents)"
MIN_INTERVAL = 2.0  # seconds between requests
MAX_BYTES = 30 * 1024 * 1024
RETRIES = 3


class Refused(RuntimeError):
    """The host said no (or looks like it did): stop the whole run, never work around it."""


class Unavailable(RuntimeError):
    """This one document can't be had (missing, not a PDF, too big); the run goes on."""


@dataclass(frozen=True)
class Fetched:
    path: Path
    retrieved_at: str
    sha256: str


class Fetcher:
    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self.client = httpx.Client(
            headers={"User-Agent": USER_AGENT}, timeout=60, follow_redirects=False
        )
        self.last = 0.0

    def _wait(self) -> None:
        pause = self.last + MIN_INTERVAL - time.monotonic()
        if pause > 0:
            time.sleep(pause)
        self.last = time.monotonic()

    def get(self, doc: Document) -> Fetched:
        """The document, from disk if fetched before, else from its host."""
        if not doc.url.startswith(ALLOWED_HOST):
            raise Unavailable(f"not on {ALLOWED_HOST}")
        path = self.folder / doc.contract_id / f"{doc.doc_type}.pdf"
        note = path.with_suffix(".json")
        if path.exists() and note.exists():
            meta = json.loads(note.read_text(encoding="utf-8"))
            return Fetched(path, meta["retrieved_at"], meta["sha256"])

        for attempt in range(RETRIES):
            self._wait()
            try:
                response = self.client.get(doc.url)
            except httpx.TransportError:
                time.sleep(5 * (attempt + 1))
                continue
            if response.status_code in (401, 403, 429, 451) or 300 <= response.status_code < 400:
                raise Refused(f"{doc.url}: {response.status_code}")
            if response.status_code == 404:
                raise Unavailable("not found")
            if response.status_code >= 500:
                time.sleep(5 * (attempt + 1))
                continue
            data = response.content
            if not data.startswith(b"%PDF"):
                # A challenge page instead of a PDF is a refusal, not a broken file.
                if b"<html" in data[:2000].lower():
                    raise Refused(f"{doc.url}: a web page instead of the PDF")
                raise Unavailable("not a PDF")
            if len(data) > MAX_BYTES:
                raise Unavailable("larger than 30 MB")
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
            fetched = Fetched(
                path,
                datetime.now(UTC).isoformat(timespec="seconds"),
                hashlib.sha256(data).hexdigest(),
            )
            note.write_text(
                json.dumps(
                    {"url": doc.url, "retrieved_at": fetched.retrieved_at, "sha256": fetched.sha256}
                ),
                encoding="utf-8",
            )
            return fetched
        raise Unavailable("the host kept failing")
