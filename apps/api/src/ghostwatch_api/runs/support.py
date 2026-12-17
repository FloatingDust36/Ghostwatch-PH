"""What every part of a run shares: where files are kept, and small helpers."""

import io
import json
import tempfile
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from ghostwatch_core.documents.ai import Chain
from PIL import Image

API = "https://api.transparency.dpwh.gov.ph/projects/"
GOVERNMENT_WORK = "No copyright: a work of the Philippine government (RA 8293, sec. 176)"
FOLDER = Path(tempfile.gettempdir()) / "ghostwatch-documents"  # fetched PDFs, while runs need them
UPLOADED = "uploaded-documents"


@contextmanager
def timed(chain: Chain) -> Iterator[dict]:
    """How long an AI call took and what became of each model it tried, for the step's detail
    (so a slow run can be explained afterwards). Filled in even when the call fails."""
    if len(chain.log) > 500:
        del chain.log[:-100]
    mark = len(chain.log)
    started = time.monotonic()
    found: dict = {}
    try:
        yield found
    finally:
        found["seconds"] = round(time.monotonic() - started, 1)
        found["models"] = chain.log[mark:]


def plural(n: int, word: str) -> str:
    return f"{n} {word}" if n == 1 else f"{n} {word}s"


def jpeg(png: bytes) -> bytes:
    """A page picture as a JPEG, a fifth the size."""
    out = io.BytesIO()
    Image.open(io.BytesIO(png)).convert("RGB").save(out, "JPEG", quality=80)
    return out.getvalue()


def json_safe(value: Any) -> Any:
    return json.loads(json.dumps(value, default=str))
