"""Fictional contractor names, shaped like real DPWH contractor records.

Names are built from invented syllables, so they read as plausible company names without being
real ones. A test checks them against the real snapshot's contractors when it is available.
"""

import numpy as np

SYLLABLES = [
    "ba", "da", "ga", "ka", "la", "ma", "na", "pa", "ra", "sa", "ta", "ya",
    "bel", "dan", "gor", "kel", "lun", "mar", "nor", "pel", "ren", "sil", "tor", "val",
    "bri", "cro", "dre", "fla", "gre", "pri", "tre", "vin", "zan", "quo", "xel", "jor",
]  # fmt: skip
SUFFIXES = [
    "BUILDERS",
    "BUILDERS INC.",
    "BUILDERS CORPORATION",
    "CONSTRUCTION",
    "CONSTRUCTION CORP.",
    "CONSTRUCTION AND DEVELOPMENT CORPORATION",
    "CONSTRUCTION & SUPPLY",
    "ENTERPRISES",
    "ENGINEERING SERVICES",
    "DEVELOPMENT CORPORATION",
]
FIRST_ID = 900_001  # real contractor IDs run 108–59,636, so these can never collide


def _stem(rng: np.random.Generator) -> str:
    parts = rng.choice(SYLLABLES, size=rng.integers(2, 4))
    return "".join(parts).upper()


def contractors(count: int, rng: np.random.Generator) -> list[tuple[str, str]]:
    """(name, contractor_id) pairs. Some names carry their own parentheses, as real ones do."""
    seen: set[str] = set()
    result = []
    while len(result) < count:
        name = f"{_stem(rng)} {rng.choice(SUFFIXES)}"
        if rng.random() < 0.15:
            initials = ".".join(chr(65 + int(i)) for i in rng.integers(0, 26, 2))
            name = f"{initials}. {name}"
        if rng.random() < 0.03:
            name = f"{name} (FORMERLY: {_stem(rng)} {rng.choice(SUFFIXES)})"
        if name in seen:
            continue
        seen.add(name)
        result.append((name, str(FIRST_ID + len(result))))
    return result
