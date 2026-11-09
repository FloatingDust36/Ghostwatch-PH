"""Supabase over HTTPS with the secret key: the database's functions and private Storage. The
developer's network drops direct database connections, so the pipeline never opens one."""

from typing import Any

import httpx

from ghostwatch_pipeline.settings import setting


class SupabaseError(RuntimeError):
    pass


class Supabase:
    def __init__(self, schema: str = "public") -> None:
        self.schema = schema
        self.url = setting("SUPABASE_URL").rstrip("/")
        key = setting("SUPABASE_SECRET_KEY")
        self.client = httpx.Client(
            headers={"apikey": key, "Authorization": f"Bearer {key}"}, timeout=60
        )

    def rpc(self, function: str, args: dict[str, Any]) -> Any:
        """Call a database function (one transaction)."""
        response = self.client.post(
            f"{self.url}/rest/v1/rpc/{function}",
            json=args,
            headers={"Content-Profile": self.schema, "Accept-Profile": self.schema},
        )
        if response.status_code == 204:
            return None
        if response.status_code != 200:
            raise SupabaseError(f"{function}: {response.status_code} {response.text[:300]}")
        return response.json()

    def upload(self, bucket: str, path: str, data: bytes, content_type: str) -> None:
        """Write a file to Storage, replacing one already there."""
        response = self.client.post(
            f"{self.url}/storage/v1/object/{bucket}/{path}",
            content=data,
            headers={"Content-Type": content_type, "x-upsert": "true"},
        )
        if response.status_code != 200:
            raise SupabaseError(
                f"upload {bucket}/{path}: {response.status_code} {response.text[:200]}"
            )
