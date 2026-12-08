"""Supabase over HTTPS with the secret key: the database's functions and private Storage. The
developer's network drops direct database connections, so the pipeline never opens one."""

import time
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
            headers={"apikey": key, "Authorization": f"Bearer {key}"}, timeout=300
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

    def _send(self, method: str, url: str, **kwargs: Any) -> httpx.Response:
        """A request, tried again when the connection drops (the same request lands in the same
        place, so trying again is safe)."""
        for attempt in range(5):
            try:
                return self.client.request(method, url, **kwargs)
            except httpx.TransportError:
                if attempt == 4:
                    raise
                time.sleep(3 * (attempt + 1))
        raise AssertionError("unreachable")

    def upload(self, bucket: str, path: str, data: bytes, content_type: str) -> None:
        """Write a file to Storage, replacing one already there."""
        response = self._send(
            "POST",
            f"{self.url}/storage/v1/object/{bucket}/{path}",
            content=data,
            headers={"Content-Type": content_type, "x-upsert": "true"},
        )
        if response.status_code != 200:
            raise SupabaseError(
                f"upload {bucket}/{path}: {response.status_code} {response.text[:200]}"
            )

    def download(self, bucket: str, path: str) -> bytes:
        response = self._send("GET", f"{self.url}/storage/v1/object/{bucket}/{path}")
        if response.status_code != 200:
            raise SupabaseError(f"download {bucket}/{path}: {response.status_code}")
        return response.content

    def upsert(self, table: str, rows: list[dict[str, Any]]) -> None:
        """Insert rows, replacing any with the same primary key. A dropped connection is tried
        again, which is safe: the same rows land in the same places."""
        for attempt in range(4):
            try:
                response = self.client.post(
                    f"{self.url}/rest/v1/{table}",
                    json=rows,
                    headers={
                        "Content-Profile": self.schema,
                        "Prefer": "resolution=merge-duplicates,return=minimal",
                    },
                )
                break
            except httpx.TransportError:
                if attempt == 3:
                    raise
                time.sleep(2 * (attempt + 1))
        if response.status_code not in (200, 201, 204):
            raise SupabaseError(f"{table}: {response.status_code} {response.text[:300]}")
