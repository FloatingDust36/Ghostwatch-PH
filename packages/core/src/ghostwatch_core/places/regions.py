"""Region names: PSA's, the ones DPWH writes in its records, and the ones people read."""

BARMM = "Bangsamoro Autonomous Region in Muslim Mindanao"
DPWH_REGION_NAMES = {  # PSA's region names that DPWH writes differently
    "National Capital Region (NCR)": "National Capital Region",
    "Cordillera Administrative Region (CAR)": "Cordillera Administrative Region",
    "MIMAROPA Region": "Region IV-B",
    "Bangsamoro Autonomous Region In Muslim Mindanao (BARMM)": BARMM,
}
# DPWH's region names, north to south, with the names people read.
REGION_LABELS = {
    "National Capital Region": "National Capital Region (NCR)",
    "Cordillera Administrative Region": "Cordillera Administrative Region (CAR)",
    "Region I": "Ilocos Region (Region I)",
    "Region II": "Cagayan Valley (Region II)",
    "Region III": "Central Luzon (Region III)",
    "Region IV-A": "CALABARZON (Region IV-A)",
    "Region IV-B": "MIMAROPA Region",  # renamed in 2016 (RA 10879); DPWH still writes IV-B
    "Region V": "Bicol Region (Region V)",
    "Region VI": "Western Visayas (Region VI)",
    "Negros Island Region": "Negros Island Region (NIR)",
    "Region VII": "Central Visayas (Region VII)",
    "Region VIII": "Eastern Visayas (Region VIII)",
    "Region IX": "Zamboanga Peninsula (Region IX)",
    "Region X": "Northern Mindanao (Region X)",
    "Region XI": "Davao Region (Region XI)",
    "Region XII": "SOCCSKSARGEN (Region XII)",
    "Region XIII": "Caraga (Region XIII)",
    BARMM: "Bangsamoro (BARMM)",
}
REGION_ORDER = list(REGION_LABELS)


def dpwh_region(psa_region: str) -> str:
    """The name DPWH uses for a PSA region."""
    if psa_region in DPWH_REGION_NAMES:
        return DPWH_REGION_NAMES[psa_region]
    return psa_region.split(" (")[0]  # "Region I (Ilocos Region)" -> "Region I"
