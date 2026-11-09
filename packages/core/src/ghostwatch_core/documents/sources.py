"""Where contract documents may be fetched from: only PDF links on dcs.infrawatch.ph.
www.dpwh.gov.ph and archive.dpwh.gov.ph sit behind bot protection and are never fetched (hard
rule 1, A14 spec decision 1); some dcs links are ZIP bundles of bid documents and plans, skipped."""

from dataclasses import dataclass

ALLOWED_HOST = "https://dcs.infrawatch.ph/"
DOC_TYPES = ("contract_agreement", "notice_of_award", "notice_to_proceed", "advertisement")


@dataclass(frozen=True)
class Document:
    contract_id: str
    doc_type: str
    url: str


def fetchable(url: str | None) -> bool:
    """A PDF link on the one host documents are fetched from."""
    return bool(url) and url.startswith(ALLOWED_HOST) and url.lower().endswith(".pdf")
