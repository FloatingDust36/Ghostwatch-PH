"""Which documents to read, in what order (spec decision 2): the projects with the most kinds of
red flag first ("Worth a closer look"), then the rest with any red flag, largest contract first.
Only PDF links (some are ZIP bundles of bid documents and plans), and only on dcs.infrawatch.ph:
www.dpwh.gov.ph and archive.dpwh.gov.ph sit behind bot protection (hard rule 1, spec decision 1)."""

from dataclasses import dataclass
from pathlib import Path

import duckdb

ALLOWED_HOST = "https://dcs.infrawatch.ph/"
DOC_TYPES = ("contract_agreement", "notice_of_award", "notice_to_proceed", "advertisement")


@dataclass(frozen=True)
class Document:
    contract_id: str
    doc_type: str
    url: str


def queue(snapshot: Path) -> list[Document]:
    con = duckdb.connect()
    rows = con.execute(
        f"""
        select contract_id, {", ".join(f"{t}_url" for t in DOC_TYPES)}
        from read_parquet(?)
        where len(red_flags) > 0
        order by len(list_distinct(list_transform(red_flags, f -> f.code))) >= 3 desc,
                 award_amount desc nulls last, contract_id
        """,
        [str(snapshot / "projects.parquet")],
    ).fetchall()
    return [
        Document(row[0], doc_type, url)
        for row in rows
        for doc_type, url in zip(DOC_TYPES, row[1:], strict=True)
        if url and url.startswith(ALLOWED_HOST) and url.lower().endswith(".pdf")
    ]
