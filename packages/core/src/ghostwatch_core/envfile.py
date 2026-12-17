"""Reading settings from the repo's .env file, the same way for every app."""

import re
from pathlib import Path

# A setting's name: capital letters, digits and underscores.
NAME = re.compile(r"[A-Z_][A-Z0-9_]*")
_LINE = re.compile(rf"^({NAME.pattern})=(.*)$", re.MULTILINE)


def read_env_file(path: Path) -> dict[str, str]:
    """NAME=value lines; comments and blank lines skipped. No quoting or expansion. A missing
    file is an empty one, as a deployed app has none and gets its settings from the environment."""
    if not path.exists():
        return {}
    return {k: v.strip() for k, v in _LINE.findall(path.read_text(encoding="utf-8"))}
