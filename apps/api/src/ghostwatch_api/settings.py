"""The API's settings, from the repo root's .env (names explained in .env.example).

Real environment variables win over .env, so a host can set them without a file.
"""

import os
import re
from dataclasses import dataclass
from functools import cache
from pathlib import Path

from ghostwatch_core.documents.text import PAGE_BUDGET

ROOT = Path(__file__).resolve().parents[4]  # apps/api/src/ghostwatch_api -> repo root
NAMES = (
    "SUPABASE_URL",
    "SUPABASE_PUBLISHABLE_KEY",
    "SUPABASE_JWKS_URL",
    "SUPABASE_SECRET_KEY",
    "CODE_PEPPER",
)


@dataclass(frozen=True)
class Settings:
    supabase_url: str
    supabase_publishable_key: str
    supabase_jwks_url: str
    supabase_secret_key: str
    code_pepper: bytes

    def __repr__(self) -> str:  # never print secrets by accident
        return f"Settings(supabase_url={self.supabase_url!r}, …)"


def read_env_file(path: Path) -> dict[str, str]:
    """NAME=value lines; comments and blank lines skipped. No quoting or expansion."""
    if not path.exists():
        return {}
    text = path.read_text(encoding="utf-8")
    return {k: v.strip() for k, v in re.findall(r"^([A-Z_][A-Z0-9_]*)=(.*)$", text, re.MULTILINE)}


@cache
def settings() -> Settings:
    values = read_env_file(ROOT / ".env") | {n: os.environ[n] for n in NAMES if n in os.environ}
    missing = [n for n in NAMES if not values.get(n)]
    if missing:
        raise RuntimeError(f"Missing settings (see .env.example): {', '.join(missing)}")
    return Settings(
        supabase_url=values["SUPABASE_URL"].rstrip("/"),
        supabase_publishable_key=values["SUPABASE_PUBLISHABLE_KEY"],
        supabase_jwks_url=values["SUPABASE_JWKS_URL"],
        supabase_secret_key=values["SUPABASE_SECRET_KEY"],
        code_pepper=bytes.fromhex(values["CODE_PEPPER"]),
    )


def ai_keys() -> dict[str, str]:
    """The free AI providers' keys for reading documents (A14), by provider; a provider without
    a key is skipped, and with none at all a document is marked as not read yet."""
    values = read_env_file(ROOT / ".env") | dict(os.environ)
    names = {"groq": "GROQ_API_KEY", "openrouter": "OPENROUTER_API_KEY"}
    return {provider: values[name] for provider, name in names.items() if values.get(name)}


def page_budget() -> int:
    """The most pages of one document the AI reads, those it asks for included (ADR 0083). Set
    PAGE_BUDGET to change it; at least 2 and at most 40."""
    values = read_env_file(ROOT / ".env") | dict(os.environ)
    try:
        wanted = int(values.get("PAGE_BUDGET", PAGE_BUDGET))
    except ValueError:
        wanted = PAGE_BUDGET
    return max(2, min(40, wanted))
