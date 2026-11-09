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

    def upload(
        self, bucket: str, path: str, data: bytes, content_type: str, upsert: bool = False
    ) -> None:
        response = self.client.post(
            f"{self.url}/storage/v1/object/{bucket}/{path}",
            content=data,
            headers={"Content-Type": content_type, "x-upsert": "true" if upsert else "false"},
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

    def copy(self, bucket: str, path: str, to_bucket: str, to_path: str) -> None:
        response = self.client.post(
            f"{self.url}/storage/v1/object/copy",
            json={
                "bucketId": bucket,
                "sourceKey": path,
                "destinationBucket": to_bucket,
                "destinationKey": to_path,
            },
        )
        if response.status_code != 200:
            raise SupabaseError(f"copy {bucket}/{path}: {response.status_code}")

    def signed_url(self, bucket: str, path: str, seconds: int = 600) -> str:
        """A link to a private file that stops working after a few minutes."""
        response = self.client.post(
            f"{self.url}/storage/v1/object/sign/{bucket}/{path}", json={"expiresIn": seconds}
        )
        if response.status_code != 200:
            raise SupabaseError(f"sign {bucket}/{path}: {response.status_code}")
        return f"{self.url}/storage/v1{response.json()['signedURL']}"

    def public_url(self, bucket: str, path: str) -> str:
        return f"{self.url}/storage/v1/object/public/{bucket}/{path}"

    def invite_link(self, email: str, redirect_to: str) -> tuple[str, str]:
        """Create an invited account and return (user id, the link that lets them set a password).
        No email is sent: the admin passes the link on (Supabase's built-in mail only reaches the
        project's own team)."""
        response = self.client.post(
            f"{self.url}/auth/v1/admin/generate_link",
            json={"type": "invite", "email": email, "redirect_to": redirect_to},
        )
        if response.status_code == 422:
            raise ValueError("This email already has an account.")
        if response.status_code != 200:
            raise SupabaseError(f"invite: {response.status_code} {response.text[:200]}")
        data = response.json()
        user_id = data.get("id") or data.get("user", {}).get("id")
        link = data.get("action_link") or data.get("properties", {}).get("action_link")
        if not user_id or not link:
            raise SupabaseError("invite: unexpected answer")
        return user_id, link

    def delete_user(self, user_id: str) -> None:
        response = self.client.delete(f"{self.url}/auth/v1/admin/users/{user_id}")
        if response.status_code not in (200, 404):
            raise SupabaseError(f"delete user: {response.status_code}")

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
