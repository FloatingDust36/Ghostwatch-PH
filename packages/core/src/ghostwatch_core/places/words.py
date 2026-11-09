"""How place names are written in DPWH's and PSA's lists: abbreviations and Roman numerals."""

ABBREVIATIONS = {
    r"\bsta\b\.?": "santa",
    r"\bsto\b\.?": "santo",
    r"\bsn\b\.?": "san",
    r"\bgen\b\.?": "general",
    r"\bpres\b\.?": "president",
    r"\bsr\b\.?": "senior",
}
ROMAN = (("viii", "8"), ("vii", "7"), ("iii", "3"), ("vi", "6"), ("iv", "4"), ("ix", "9"),
         ("ii", "2"), ("v", "5"), ("x", "10"), ("i", "1"))  # fmt: skip
