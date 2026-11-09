"""Settings from the repo's .env (names explained in .env.example). Real environment variables win."""

import os
import re
from functools import cache

from ghostwatch_pipeline.paths import DATA, REPO_ROOT

DOCUMENTS = DATA / "documents"  # downloaded PDFs and their notes (gitignored, hard rule 5)


@cache
def env() -> dict[str, str]:
    path = REPO_ROOT / ".env"
    values = {}
    if path.exists():
        text = path.read_text(encoding="utf-8")
        values = {
            k: v.strip() for k, v in re.findall(r"^([A-Z_][A-Z0-9_]*)=(.*)$", text, re.MULTILINE)
        }
    return values | {k: v for k, v in os.environ.items() if k in values or k.endswith("_API_KEY")}


def setting(name: str) -> str:
    value = env().get(name, "")
    if not value:
        raise RuntimeError(f"Missing setting {name} (see .env.example)")
    return value
