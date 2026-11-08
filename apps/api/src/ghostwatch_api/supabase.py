"""Supabase over HTTPS, with the secret key (the service_role): the database's functions through
Supabase's API, and Storage. The developer's network drops direct database connections, so the
API never opens one (docs/plans/2026-11-08-reports.md).
"""

from typing import Any

import httpx

from ghostwatch_api.settings import Settings


class SupabaseError(RuntimeError):
    """Supabase answered with an error: the API turns it into a 502, never shows its details."""


class Supabase:
    def __init__(self, settings: Settings, schema: str = "public") -> None:
        # The API's tests use the test schema; everything else uses public.
        self.schema = schema
        self.url = settings.supabase_url
        key = settings.supabase_secret_key
        self.client = httpx.Client(
            headers={"apikey": key, "Authorization": f"Bearer {key}"}, timeout=20
        )

    def rpc(self, function: str, args: dict[str, Any]) -> Any:
        """Call a database function; it runs as one transaction."""
        response = self.client.post(
            f"{self.url}/rest/v1/rpc/{function}",
            json=args,
            headers={"Content-Profile": self.schema, "Accept-Profile": self.schema},
        )
        if response.status_code == 204:  # a function that returns nothing
            return None
        if response.status_code != 200:
            raise SupabaseError(f"{function}: {response.status_code} {response.text[:200]}")
        return response.json()

    def upload(self, bucket: str, path: str, data: bytes, content_type: str) -> None:
        response = self.client.post(
            f"{self.url}/storage/v1/object/{bucket}/{path}",
            content=data,
            headers={"Content-Type": content_type, "x-upsert": "false"},
        )
        if response.status_code != 200:
            raise SupabaseError(f"upload {bucket}/{path}: {response.status_code}")

    def download(self, bucket: str, path: str) -> bytes:
        response = self.client.get(f"{self.url}/storage/v1/object/{bucket}/{path}")
        if response.status_code != 200:
            raise SupabaseError(f"download {bucket}/{path}: {response.status_code}")
        return response.content

    def remove(self, bucket: str, paths: list[str]) -> None:
        if not paths:
            return
        response = self.client.request(
            "DELETE", f"{self.url}/storage/v1/object/{bucket}", json={"prefixes": paths}
        )
        if response.status_code != 200:
            raise SupabaseError(f"remove from {bucket}: {response.status_code}")

    def files(self, bucket: str, folder: str) -> list[str]:
        """Every file under a folder (one level of subfolders, as the API stores photos)."""
        found: list[str] = []
        for entry in self._list(bucket, folder):
            name = f"{folder}/{entry['name']}"
            if entry.get("id") is None:  # a subfolder
                found += [f"{name}/{e['name']}" for e in self._list(bucket, name)]
            else:
                found.append(name)
        return found

    def _list(self, bucket: str, prefix: str) -> list[dict]:
        response = self.client.post(
            f"{self.url}/storage/v1/object/list/{bucket}",
            json={"prefix": prefix, "limit": 1000},
        )
        if response.status_code != 200:
            raise SupabaseError(f"list {bucket}/{prefix}: {response.status_code}")
        return response.json()
