"""PSA's Philippine Standard Geographic Code (PSGC): one release's places, and the barangay
changes PSA recorded. Read from PSA's files by apps/pipeline (places/psgc.py)."""

from dataclasses import dataclass, field

TOWN_LEVELS = ("City", "Mun", "SubMun")


@dataclass
class Psgc:
    """Every place in one PSGC release, by its 10-digit code."""

    names: dict[str, str]
    levels: dict[str, str]
    # Old 9-digit codes ("correspondence codes") of barangays, to their current codes.
    by_old_code: dict[str, str] = field(default_factory=dict)

    def barangays(self) -> list[str]:
        return [code for code, level in self.levels.items() if level == "Bgy"]

    def town_of(self, code: str) -> str:
        """A barangay's city or municipality. Manila's barangays sit under districts
        (sub-municipalities); their municipality is the City of Manila."""
        town = code[:7] + "000"
        if self.levels.get(town) == "SubMun":
            return code[:5] + "00000"
        return town

    def province_of(self, code: str) -> str | None:
        """The province, or None for a city outside any province (highly urbanized and
        independent component cities, and all of NCR)."""
        province = code[:5] + "00000"
        return province if self.levels.get(province) == "Prov" else None

    def region_of(self, code: str) -> str:
        return code[:2] + "00000000"


@dataclass
class Changes:
    """Barangay changes recorded by PSA, each keyed by 10-digit codes."""

    # A new barangay made of several old ones: new code -> old codes.
    merges: dict[str, list[str]] = field(default_factory=dict)
    # An old barangay divided into several new ones: old code -> (old name, new codes).
    divisions: dict[str, tuple[str, list[str]]] = field(default_factory=dict)
    # A barangay carved out of another that still exists: new code -> old code.
    carved: dict[str, str] = field(default_factory=dict)
    # Same barangay, new name (renaming or correction): code -> new name.
    renamed: dict[str, str] = field(default_factory=dict)
    # Same barangay, new code (transfers between municipalities, provinces, or regions): old -> new.
    recoded: dict[str, str] = field(default_factory=dict)
