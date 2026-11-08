"""Tracking codes and the hashes stored in their place.

A code is shown to the reporter once; the database keeps only an HMAC of it (with the settings'
pepper), so neither a copy of the database nor staff can turn a stored row back into a code, and
nothing links a code to a person. The sender's network address is kept the same way, only to
count reports per network.
"""

import hashlib
import hmac
import re
import secrets

# Crockford's base32: no I, L, O, U, so a code read aloud or retyped is hard to get wrong.
ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
CODE = re.compile(r"^GW-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$")


def new_code() -> str:
    """A fresh code like GW-7KQ4M-2XP9D: 50 random bits, far too many to guess."""
    chars = "".join(secrets.choice(ALPHABET) for _ in range(10))
    return f"GW-{chars[:5]}-{chars[5:]}"


def normalize(code: str) -> str | None:
    """A code as typed (any case, spaces, the look-alikes O, I, L) in its canonical form, or None."""
    cleaned = re.sub(r"[\s-]", "", code.upper()).translate(str.maketrans("OIL", "011"))
    cleaned = cleaned.removeprefix("GW")
    candidate = f"GW-{cleaned[:5]}-{cleaned[5:]}"
    return candidate if CODE.match(candidate) else None


def code_hash(pepper: bytes, code: str) -> str:
    return hmac.new(pepper, f"code:{code}".encode(), hashlib.sha256).hexdigest()


def source_hash(pepper: bytes, address: str) -> str:
    return hmac.new(pepper, f"source:{address}".encode(), hashlib.sha256).hexdigest()
