"""Saving what each document showed to Supabase's `document_findings` table, over HTTPS with the
secret key (the developer's network drops direct database connections). One row per project and
document type, replaced when read again, so a rerun never leaves half-written results
(acceptance 3). The map's card reads the table directly."""

from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime

import httpx

from ghostwatch_pipeline.documents.config import setting


@dataclass
class Finding:
    contract_id: str
    doc_type: str
    url: str
    status: str  # read | unreadable | abstained
    retrieved_at: str | None = None
    sha256: str | None = None
    text_source: str | None = None  # text | ocr
    reader: str | None = None  # provider/model
    facts: dict = field(default_factory=dict)
    red_flags: list = field(default_factory=list)


class Store:
    def __init__(self, schema: str = "public") -> None:
        self.schema = schema
        self.url = setting("SUPABASE_URL").rstrip("/")
        key = setting("SUPABASE_SECRET_KEY")
        self.client = httpx.Client(
            headers={
                "apikey": key,
                "Authorization": f"Bearer {key}",
                "Content-Profile": schema,
                "Accept-Profile": schema,
            },
            timeout=30,
        )

    def done(self) -> set[tuple[str, str]]:
        """(contract_id, doc_type) already read or found unreadable: skipped on a rerun.
        Abstained ones are tried again."""
        done: set[tuple[str, str]] = set()
        start = 0
        while True:
            response = self.client.get(
                f"{self.url}/rest/v1/document_findings",
                params={"select": "contract_id,doc_type", "status": "neq.abstained"},
                headers={"Range": f"{start}-{start + 999}"},
            )
            response.raise_for_status()
            rows = response.json()
            done |= {(r["contract_id"], r["doc_type"]) for r in rows}
            if len(rows) < 1000:
                return done
            start += 1000

    def save(self, finding: Finding) -> None:
        response = self.client.post(
            f"{self.url}/rest/v1/document_findings",
            params={"on_conflict": "contract_id,doc_type"},
            json={**asdict(finding), "checked_at": datetime.now(UTC).isoformat()},
            headers={"Prefer": "resolution=merge-duplicates,return=minimal"},
        )
        if response.status_code not in (200, 201, 204):
            raise RuntimeError(
                f"saving {finding.contract_id}: {response.status_code} {response.text[:200]}"
            )
