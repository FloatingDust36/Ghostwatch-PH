"""Settings from the repo's .env (names explained in .env.example). Real environment variables win.
The pipeline uses them only to write to Supabase (fingerprints, PSA's names)."""

import os
import re
from functools import cache

from ghostwatch_pipeline.paths import REPO_ROOT


@cache
def env() -> dict[str, str]:
    path = REPO_ROOT / ".env"
    values = {}
    if path.exists():
        text = path.read_text(encoding="utf-8")
        values = {
            k: v.strip() for k, v in re.findall(r"^([A-Z_][A-Z0-9_]*)=(.*)$", text, re.MULTILINE)
        }
    return values | {k: v for k, v in os.environ.items() if k in values}


def setting(name: str) -> str:
    value = env().get(name, "")
    if not value:
        raise RuntimeError(f"Missing setting {name} (see .env.example)")
    return value
