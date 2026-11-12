"""Bounded server-side transport for the USDA FoodData Central API."""

import os
import re

import httpx
from fastapi import HTTPException


async def fetch_usda(path: str, *, body: dict | None = None, transport=None) -> dict:
    if not re.fullmatch(r"foods/search|food/[1-9][0-9]*", path):
        raise HTTPException(400, "Invalid food request.")
    key = os.environ.get("USDA_API_KEY", "").strip()
    if not key:
        raise HTTPException(503, "Food search is not configured.")
    try:
        async with httpx.AsyncClient(
            timeout=12, transport=transport, follow_redirects=False
        ) as client:
            url = f"https://api.nal.usda.gov/fdc/v1/{path}"
            response = await client.request(
                "POST" if body is not None else "GET",
                url,
                params={"api_key": key},
                json=body,
            )
            if response.status_code in (401, 403, 429):
                raise HTTPException(503, "Food search is temporarily unavailable.")
            if response.status_code == 404:
                raise HTTPException(404, "This food is no longer available.")
            if response.status_code != 200:
                raise HTTPException(502, "Couldn’t load food data.")
            result = response.json()
            if not isinstance(result, dict):
                raise TypeError("Invalid food data")
            return result
    except httpx.TimeoutException:
        raise HTTPException(
            504, "Food search took too long. Please try again."
        ) from None
    except httpx.RequestError:
        raise HTTPException(503, "Food search is temporarily unavailable.") from None
    except (ValueError, TypeError):
        raise HTTPException(502, "Couldn’t load food data.") from None
