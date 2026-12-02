"""Authenticate core API requests against the configured Supabase Auth server."""

import os
from typing import Annotated, Literal
from urllib.parse import urlsplit
from uuid import UUID

import httpx
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel

bearer = HTTPBearer(auto_error=False)


class AuthenticatedUser(BaseModel):
    id: UUID
    role: Literal["authenticated"]
    aud: Literal["authenticated"]


def unauthorized() -> HTTPException:
    return HTTPException(
        401, "Sign in to continue.", headers={"WWW-Authenticate": "Bearer"}
    )


def auth_configuration() -> tuple[str, str]:
    base = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    key = os.environ.get("SUPABASE_PUBLISHABLE_KEY", "").strip()
    try:
        parsed = urlsplit(base)
        _ = parsed.port
    except ValueError:
        raise HTTPException(503, "Account verification is unavailable.") from None
    local = parsed.hostname in ("localhost", "127.0.0.1", "::1")
    if (
        not key
        or not parsed.hostname
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
        or parsed.path
        or (parsed.scheme != "https" and not (local and parsed.scheme == "http"))
    ):
        raise HTTPException(503, "Account verification is unavailable.")
    return base, key


async def require_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> AuthenticatedUser:
    if (
        not credentials
        or not credentials.credentials.strip()
        or len(credentials.credentials) > 8192
    ):
        raise unauthorized()
    base, key = auth_configuration()
    try:
        async with httpx.AsyncClient(timeout=5, follow_redirects=False) as client:
            response = await client.get(
                f"{base}/auth/v1/user",
                headers={
                    "Authorization": f"Bearer {credentials.credentials}",
                    "apikey": key,
                },
            )
    except httpx.HTTPError:
        raise HTTPException(503, "Account verification is unavailable.") from None
    if response.status_code in (401, 403):
        raise unauthorized()
    if response.status_code != 200:
        raise HTTPException(503, "Account verification is unavailable.")
    try:
        return AuthenticatedUser.model_validate(response.json())
    except (ValueError, TypeError):
        raise HTTPException(503, "Account verification is unavailable.") from None
