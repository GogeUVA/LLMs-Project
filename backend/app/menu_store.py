"""Session-bound, bounded PostgreSQL RPC access over existing Supabase HTTP APIs."""

import asyncio
import re
from collections import OrderedDict
from datetime import datetime
from functools import partial

import httpx
from fastapi import Request

from .auth import auth_configuration
from .meal_composition import construct
from .meal_constraints import UVA_TIMEZONE

_build_cache: OrderedDict[tuple[str, str], dict] = OrderedDict()


class MenuUnavailable(Exception):
    def __init__(self):
        super().__init__("Menu search is temporarily unavailable.")


class MenuStore:
    def __init__(
        self, base: str, key: str, token: str, client: httpx.AsyncClient | None = None
    ):
        self.base, self.key, self.token, self.client = base, key, token, client

    async def _rpc(self, name, payload):
        async def perform(client):
            response = await client.post(
                f"{self.base}/rest/v1/rpc/{name}",
                json=payload,
                headers={"apikey": self.key, "Authorization": f"Bearer {self.token}"},
                timeout=8,
            )
            response.raise_for_status()
            if len(response.content) > 1_000_000:
                raise MenuUnavailable()
            return response.json()

        try:
            if self.client is not None:
                return await perform(self.client)
            async with httpx.AsyncClient(follow_redirects=False) as client:
                return await perform(client)
        except (httpx.HTTPError, ValueError, TypeError):
            raise MenuUnavailable() from None

    async def legacy_menu(self):
        records = await self._rpc("legacy_menu_records", {})
        if (
            not isinstance(records, list)
            or len(records) > 100
            or any(not isinstance(row, dict) or not row.get("id") for row in records)
        ):
            raise MenuUnavailable()
        return records

    async def search(self, query):
        result = await self._rpc("search_menu", {"p_query": query, "p_limit": 24})
        if (
            not isinstance(result, dict)
            or not isinstance(result.get("candidates"), list)
            or len(result["candidates"]) > 100
            or type(result.get("distinct_count")) is not int
            or type(result.get("variant_count")) is not int
            or not isinstance(result.get("facets"), dict)
        ):
            raise MenuUnavailable()
        if result.get("has_builds"):
            result = await self._with_builds(result, query)
        return result

    async def _with_builds(self, result, query):
        key = (self.base, str(result.get("import_id")))
        data = _build_cache.get(key)
        if data is None:
            data = await self._rpc("menu_build_data", {})
            if (
                not isinstance(data, dict)
                or not isinstance(data.get("bases"), list)
                or len(data["bases"]) > 100
                or not isinstance(data.get("groups"), list)
                or len(data["groups"]) > 20
            ):
                raise MenuUnavailable()
            _build_cache[key] = data
            if len(_build_cache) > 4:
                _build_cache.popitem(last=False)
        result = {**result, "search_complete": True}
        families = {}
        build_count = 0
        for base in data["bases"]:
            if (
                query.get("location")
                and base["location"].casefold() != query["location"].casefold()
            ):
                continue
            if query.get("category") and query["category"] != "bowl":
                continue
            if query.get("text") and not all(
                word in (base["item_name"] + " " + base["variant"]).casefold()
                for word in query["text"].casefold().split()
            ):
                continue
            groups = [
                g for g in data["groups"] if g["location_id"] == base["location_id"]
            ]
            if not groups:
                continue
            built = await asyncio.to_thread(
                construct,
                base,
                groups,
                query,
                max_nodes=1500,
                best_key=partial(self._rank, query=query),
            )
            result["search_complete"] &= built.complete
            build_count += built.match_count
            if built.candidates:
                family = (
                    base["location_id"],
                    re.sub(
                        r" - (small|regular|large)$", "", base["item_name"].casefold()
                    ),
                )
                best = built.candidates[0]
                if family not in families or self._rank(best, query) < self._rank(
                    families[family], query
                ):
                    families[family] = best
        merged = sorted(
            [*result["candidates"], *families.values()],
            key=lambda row: self._rank(row, query),
        )
        result["candidates"] = merged[:24]
        result["distinct_count"] += len(families)
        result["variant_count"] += build_count
        result["counts_exact"] = result["search_complete"]
        facets = {
            field: {
                option["value"]: option["count"]
                for option in result["facets"].get(field, [])
            }
            for field in ("category", "location")
        }
        for row in families.values():
            for field, values in facets.items():
                values[row[field]] = values.get(row[field], 0) + 1
        result["facets"] = {
            field: [
                {"value": name, "count": count}
                for name, count in sorted(values.items())
            ]
            for field, values in facets.items()
        }
        return result

    @staticmethod
    def _rank(row, query):
        explicit = 0
        if query.get("sort") == "protein_desc":
            explicit = -(row.get("protein_g") or 0)
        if query.get("sort") == "calories_asc":
            explicit = (
                row.get("calories_kcal")
                if row.get("calories_kcal") is not None
                else 1e9
            )
        if query.get("sort") == "target_distance":
            explicit = sum(
                abs(row[key] - target) / max(1, abs(target))
                if type(row.get(key)) in (int, float)
                else 1e9
                for key, target in query.get("targets", {}).items()
            )
        remaining = query.get("remaining", {})
        over = sum(
            max(0, row[k] - remaining[k]) / max(1, abs(remaining[k]))
            for k in ("calories_kcal", "protein_g", "carbs_g", "fat_g")
            if type(row.get(k)) in (int, float)
            and type(remaining.get(k)) in (int, float)
        )
        text = (row["item_name"] + " " + row.get("variant", "")).casefold()
        preference = sum(
            str(v).casefold() in text for v in query.get("avoid_ingredients", [])
        ) - sum(
            str(v).casefold() in text for v in query.get("preferred_ingredients", [])
        )
        return (
            explicit,
            0 if row["location"] in query.get("preferred_locations", []) else 1,
            -row.get("relevance", 1),
            over,
            preference,
            0 if row.get("nutrition_status") == "documented" else 1,
            row["id"],
        )

    async def context(self):
        context = await self._rpc(
            "meal_chat_context",
            {"p_day": datetime.now(UVA_TIMEZONE).date().isoformat()},
        )
        if (
            not isinstance(context, dict)
            or not isinstance(context.get("dietary"), dict)
            or not isinstance(context.get("remaining"), dict)
        ):
            raise MenuUnavailable()
        return context


def get_discovery_store(request: Request) -> MenuStore:
    base, key = auth_configuration()
    authorization = request.headers.get("authorization", "")
    token = authorization.removeprefix("Bearer ").removeprefix("bearer ")
    return MenuStore(base, key, token, getattr(request.app.state, "menu_http", None))
