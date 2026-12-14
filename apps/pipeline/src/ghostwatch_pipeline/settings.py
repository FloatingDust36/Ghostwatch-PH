"""Settings from the repo's .env. Real environment variables win, so a host that sets them needs
no file. The pipeline uses them only to write to Supabase (fingerprints, PSA's names)."""

import os
import re
from functools import cache

from ghostwatch_pipeline.paths import REPO_ROOT

KEY = re.compile(r"[A-Z_][A-Z0-9_]*")
LINE = re.compile(rf"^({KEY.pattern})=(.*)$", re.MULTILINE)


@cache
def env() -> dict[str, str]:
    path = REPO_ROOT / ".env"
    text = path.read_text(encoding="utf-8") if path.exists() else ""
    from_file = {k: v.strip() for k, v in LINE.findall(text)}
    # Every setting-shaped environment variable, whether or not .env mentions it: a deployed run
    # has no .env at all (.dockerignore leaves it out) and must still read its settings.
    from_environment = {k: v for k, v in os.environ.items() if KEY.fullmatch(k)}
    return from_file | from_environment


def setting(name: str) -> str:
    value = env().get(name, "")
    if not value:
        raise RuntimeError(f"Missing setting {name}: set it in .env or in the environment.")
    return value
