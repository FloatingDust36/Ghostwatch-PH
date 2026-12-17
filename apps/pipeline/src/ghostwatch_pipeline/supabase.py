"""Supabase over HTTPS with the secret key: the database's functions and private Storage. What it
shares with the API's client is in `ghostwatch_core.supabase`; this adds bulk upserts and is patient
with a dropped connection, since the developer's network drops them."""

from typing import Any

from ghostwatch_core.supabase import SupabaseClient, SupabaseError

from ghostwatch_pipeline.settings import setting

__all__ = ["Supabase", "SupabaseError"]


class Supabase(SupabaseClient):
    def __init__(self, schema: str = "public") -> None:
        super().__init__(
            setting("SUPABASE_URL"), setting("SUPABASE_SECRET_KEY"), schema, timeout=300, retries=4
        )

    def upsert(self, table: str, rows: list[dict[str, Any]]) -> None:
        """Insert rows, replacing any with the same primary key. A dropped connection is tried
        again, which is safe: the same rows land in the same places."""
        response = self._send(
            "POST",
            f"{self.url}/rest/v1/{table}",
            json=rows,
            headers={
                "Content-Profile": self.schema,
                "Prefer": "resolution=merge-duplicates,return=minimal",
            },
        )
        if response.status_code not in (200, 201, 204):
            raise SupabaseError(f"{table}: {response.status_code} {response.text[:300]}")
