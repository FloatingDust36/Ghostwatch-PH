"""Who is calling: a staff member signed in through Supabase Auth, checked on every request.

The browser sends the Supabase access token; the API checks its signature against the project's
public keys (no secret needed), then looks the person up in the staff table. Roles are never taken
from the token or the browser (A12).
"""

from dataclasses import dataclass
from functools import cache
from typing import Literal

import jwt
from fastapi import HTTPException, Request

from ghostwatch_api.settings import settings
from ghostwatch_api.supabase import Supabase

Role = Literal["investigator", "administrator"]


@dataclass(frozen=True)
class StaffMember:
    user_id: str
    email: str
    role: Role


@cache
def _keys() -> jwt.PyJWKClient:
    return jwt.PyJWKClient(settings().supabase_jwks_url, cache_keys=True, lifespan=3600)


def user_id_from(request: Request) -> str:
    """The signed-in user's id from a valid Supabase token, or 401."""
    header = request.headers.get("Authorization", "")
    token = header.removeprefix("Bearer ").strip() if header.startswith("Bearer ") else ""
    if not token:
        raise HTTPException(401, "Sign in to continue.")
    try:
        key = _keys().get_signing_key_from_jwt(token)
        claims = jwt.decode(
            token,
            key.key,
            algorithms=["ES256", "RS256"],
            audience="authenticated",
            issuer=f"{settings().supabase_url}/auth/v1",
        )
    except jwt.PyJWTError as error:
        raise HTTPException(401, "Your session has ended. Sign in again.") from error
    return claims["sub"]


def staff_member(db: Supabase, request: Request, need: Role = "investigator") -> StaffMember:
    """The active staff member making this request, with at least the role needed; 401 or 403."""
    found = db.rpc("staff_member", {"p_user_id": user_id_from(request)})
    if not found:
        raise HTTPException(403, "This account isn’t on the GhostWatch staff.")
    member = StaffMember(found["user_id"], found["email"], found["role"])
    if need == "administrator" and member.role != "administrator":
        raise HTTPException(403, "Only administrators can do this.")
    return member
