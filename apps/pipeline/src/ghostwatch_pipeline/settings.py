"""Settings from the repo's .env. Real environment variables win, so a host that sets them needs
no file. The pipeline uses them only to write to Supabase (fingerprints, PSA's names)."""

import os
from functools import cache

from ghostwatch_core.envfile import NAME, read_env_file

from ghostwatch_pipeline.paths import REPO_ROOT


@cache
def env() -> dict[str, str]:
    from_file = read_env_file(REPO_ROOT / ".env")
    # Every setting-shaped environment variable, whether or not .env mentions it: a deployed run
    # has no .env at all (.dockerignore leaves it out) and must still read its settings.
    from_environment = {k: v for k, v in os.environ.items() if NAME.fullmatch(k)}
    return from_file | from_environment


def setting(name: str) -> str:
    value = env().get(name, "")
    if not value:
        raise RuntimeError(f"Missing setting {name}: set it in .env or in the environment.")
    return value
