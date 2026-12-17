"""What the API and the pipeline share of their Supabase clients: the secret key's headers, calling
a database function, and moving files in and out of Storage, all over HTTPS. The developer's
network drops direct database connections, so neither app opens one.

Each app adds what only it needs (the API's table reads and account calls, the pipeline's bulk
upserts) in a subclass, and says how patient to be with a dropped connection.
"""

import time
from typing import Any

import httpx


class SupabaseError(RuntimeError):
    """Supabase answered with an error. The API turns it into a 502 and never shows its details."""


class SupabaseClient:
    def __init__(
        self,
        url: str,
        secret_key: str,
        schema: str = "public",
        timeout: float = 20,
        retries: int = 0,
    ) -> None:
        """`schema` is the database schema called; `retries` is how many more times a file
        transfer is tried when the connection drops (database functions are never repeated)."""
        self.schema = schema
        self.url = url.rstrip("/")
        self.retries = retries
        self.client = httpx.Client(
            headers={"apikey": secret_key, "Authorization": f"Bearer {secret_key}"},
            timeout=timeout,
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

    def _send(self, method: str, url: str, **kwargs: Any) -> httpx.Response:
        """A request, tried again when the connection drops. Only for requests that land in the
        same place when repeated (a file written to one path, rows with the same keys)."""
        for attempt in range(self.retries + 1):
            try:
                return self.client.request(method, url, **kwargs)
            except httpx.TransportError:
                if attempt == self.retries:
                    raise
                time.sleep(3 * (attempt + 1))
        raise AssertionError("unreachable")

    def upload(
        self, bucket: str, path: str, data: bytes, content_type: str, upsert: bool = False
    ) -> None:
        """Write a file to Storage; with `upsert`, replacing one already there."""
        response = self._send(
            "POST",
            f"{self.url}/storage/v1/object/{bucket}/{path}",
            content=data,
            headers={"Content-Type": content_type, "x-upsert": "true" if upsert else "false"},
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
