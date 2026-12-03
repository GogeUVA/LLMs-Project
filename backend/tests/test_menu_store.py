import importlib
import unittest

import httpx


class MenuStoreTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.api = importlib.import_module("app.menu_store")

    async def test_us56_reuses_client_passes_session_and_uses_rpc_arguments(self):
        requests = []

        def handler(request):
            requests.append(request)
            return httpx.Response(
                200,
                json={
                    "candidates": [],
                    "distinct_count": 0,
                    "variant_count": 0,
                    "facets": {},
                },
            )

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            store = self.api.MenuStore(
                "https://project.supabase.co",
                "publishable-fixture",
                "user-fixture",
                client,
            )
            await store.search({"text": "bowl'; drop table"})
            await store.search({"ranges": {"protein_g": {"min": 35}}})
        self.assertEqual(len(requests), 2)
        self.assertEqual(requests[0].headers["authorization"], "Bearer user-fixture")
        self.assertEqual(requests[0].url.path, "/rest/v1/rpc/search_menu")
        self.assertNotIn("drop", str(requests[0].url))
        self.assertIn("drop", requests[0].content.decode())

    async def test_us56_database_failures_are_safe_and_response_sizes_are_bounded(self):
        for status, body in [
            (500, {"message": "private password"}),
            (200, {"candidates": "wrong"}),
            (
                200,
                {
                    "candidates": [{}] * 101,
                    "distinct_count": 101,
                    "variant_count": 101,
                    "facets": {},
                },
            ),
        ]:
            async with httpx.AsyncClient(
                transport=httpx.MockTransport(
                    lambda _, status=status, body=body: httpx.Response(
                        status, json=body
                    )
                )
            ) as client:
                store = self.api.MenuStore(
                    "https://project.supabase.co", "fixture", "fixture", client
                )
                with self.assertRaises(self.api.MenuUnavailable) as error:
                    await store.search({})
                self.assertNotIn("password", str(error.exception))

    async def test_us56_context_is_session_bound_and_local_day_is_passed(self):
        sent = []
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(
                lambda req: (
                    sent.append(req)
                    or httpx.Response(
                        200,
                        json={
                            "dietary": {},
                            "remaining": {},
                            "preferred_locations": [],
                        },
                    )
                )
            )
        ) as client:
            store = self.api.MenuStore(
                "https://project.supabase.co", "fixture", "session-A", client
            )
            result = await store.context()
        self.assertEqual(result["dietary"], {})
        self.assertEqual(sent[0].headers["authorization"], "Bearer session-A")
        self.assertNotIn("user_id", sent[0].content.decode())

    async def test_us56_search_includes_supported_composed_meals_and_keeps_totals_authoritative(
        self,
    ):
        from test_meal_discovery import meal

        base = meal(
            "base", kind="base", total_basis="base", calories_kcal=300, protein_g=5
        )
        option = meal(
            "protein",
            kind="component",
            total_basis="additive",
            calories_kcal=100,
            protein_g=30,
        )

        def handler(request):
            if request.url.path.endswith("/search_menu"):
                return httpx.Response(
                    200,
                    json={
                        "import_id": "fixture-build-v1",
                        "has_builds": True,
                        "candidates": [],
                        "distinct_count": 0,
                        "variant_count": 0,
                        "facets": {"category": [], "location": []},
                    },
                )
            return httpx.Response(
                200,
                json={
                    "bases": [base],
                    "groups": [
                        {
                            "id": "p",
                            "location_id": "cafe",
                            "minimum": 1,
                            "maximum": 1,
                            "options": [option],
                        }
                    ],
                },
            )

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            result = await self.api.MenuStore(
                "https://fixture-build.supabase.co", "key", "token", client
            ).search({"ranges": {"protein_g": {"min": 30}}})
        self.assertEqual(result["distinct_count"], 1)
        self.assertEqual(result["candidates"][0]["protein_g"], 35)
        self.assertEqual(result["candidates"][0]["calories_kcal"], 400)
        self.assertTrue(result["search_complete"])

    async def test_us56_metadata_cache_is_versioned_bounded_and_never_contains_user_context(
        self,
    ):
        from test_meal_discovery import meal

        self.api._build_cache.clear()
        version = "v0"
        calls = []
        base = meal("base", kind="base", total_basis="base")

        async def rpc(name, payload):
            calls.append(name)
            if name == "search_menu":
                return {
                    "has_builds": True,
                    "import_id": version,
                    "candidates": [],
                    "distinct_count": 0,
                    "variant_count": 0,
                    "facets": {},
                }
            return {"bases": [base], "groups": []}

        from unittest.mock import AsyncMock

        store = self.api.MenuStore("https://isolated.supabase.co", "key", "user")
        store._rpc = AsyncMock(side_effect=rpc)
        await store.search({"location": "Elsewhere"})
        await store.search({"category": "sandwich"})
        await store.search({"text": "nonexistent"})
        await store.search({})
        self.assertEqual(calls.count("menu_build_data"), 1)
        for i in range(5):
            version = f"v{i + 1}"
            await store.search({})
        self.assertEqual(len(self.api._build_cache), 4)
        self.assertNotIn(("https://isolated.supabase.co", "v0"), self.api._build_cache)
        self.assertNotIn("user", str(self.api._build_cache))

    async def test_us56_bad_context_legacy_records_and_oversized_responses_are_safe(
        self,
    ):
        from unittest.mock import AsyncMock, patch

        store = self.api.MenuStore("https://fixture.supabase.co", "key", "session")
        store._rpc = AsyncMock(return_value=[{"id": "original"}])
        self.assertEqual(await store.legacy_menu(), [{"id": "original"}])
        store._rpc.return_value = {}
        with self.assertRaises(self.api.MenuUnavailable):
            await store.legacy_menu()
        with self.assertRaises(self.api.MenuUnavailable):
            await store.context()
        store._rpc.return_value = {"bases": "invalid", "groups": []}
        with self.assertRaises(self.api.MenuUnavailable):
            await store._with_builds({"import_id": "bad-shape"}, {})
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(
                lambda _: httpx.Response(200, content=b"x" * 1000001)
            )
        ) as client:
            store = self.api.MenuStore(
                "https://fixture.supabase.co", "key", "session", client
            )
            with self.assertRaises(self.api.MenuUnavailable):
                await store.context()
        with patch.object(self.api.httpx, "AsyncClient") as factory:
            factory.return_value.__aenter__.return_value.post = AsyncMock(
                return_value=httpx.Response(
                    200,
                    json={"dietary": {}, "remaining": {}},
                    request=httpx.Request("POST", "https://fixture.supabase.co"),
                )
            )
            self.assertEqual(
                await self.api.MenuStore(
                    "https://fixture.supabase.co", "key", "session"
                ).context(),
                {"dietary": {}, "remaining": {}},
            )

    async def test_us56_ranking_obeys_explicit_objective_before_history_and_soft_targets(
        self,
    ):
        from test_meal_discovery import meal

        high = meal("a", protein_g=40, calories_kcal=700)
        low = meal("b", protein_g=20, calories_kcal=400)
        rank = self.api.MenuStore._rank
        self.assertLess(
            rank(high, {"sort": "protein_desc"}), rank(low, {"sort": "protein_desc"})
        )
        self.assertLess(
            rank(low, {"sort": "calories_asc"}), rank(high, {"sort": "calories_asc"})
        )

    async def test_us56_request_store_binds_bearer_and_shared_transport(self):
        from types import SimpleNamespace
        from unittest.mock import patch

        from starlette.requests import Request

        client = object()
        request = Request(
            {
                "type": "http",
                "headers": [(b"authorization", b"bearer session-fixture")],
                "app": SimpleNamespace(state=SimpleNamespace(menu_http=client)),
            }
        )
        with patch.object(
            self.api,
            "auth_configuration",
            return_value=("https://fixture.supabase.co", "publishable"),
        ):
            store = self.api.get_discovery_store(request)
        self.assertEqual(store.token, "session-fixture")
        self.assertIs(store.client, client)

    async def test_us56_bowl_sizes_count_as_one_family_and_keep_the_best_variant(self):
        from unittest.mock import AsyncMock

        from test_meal_discovery import meal

        self.api._build_cache.clear()
        small = meal(
            "small",
            kind="base",
            total_basis="base",
            item_name="Acai - Small",
            protein_g=5,
        )
        regular = meal(
            "regular",
            kind="base",
            total_basis="base",
            item_name="Acai - Regular",
            protein_g=10,
        )
        topping = meal("topping", kind="component", protein_g=2)
        store = self.api.MenuStore("https://family-fixture.supabase.co", "key", "token")
        store._rpc = AsyncMock(
            return_value={
                "bases": [small, regular],
                "groups": [
                    {
                        "id": "p",
                        "location_id": "cafe",
                        "minimum": 1,
                        "maximum": 1,
                        "options": [topping],
                    }
                ],
            }
        )
        result = await store._with_builds(
            {
                "import_id": "family-v1",
                "candidates": [],
                "distinct_count": 0,
                "variant_count": 0,
                "facets": {},
            },
            {"sort": "protein_desc"},
        )
        self.assertEqual(result["distinct_count"], 1)
        self.assertEqual(result["variant_count"], 2)
        self.assertEqual(result["candidates"][0]["protein_g"], 12)

    async def test_us56_approximate_target_ranks_nearest_without_inventing_a_minimum(
        self,
    ):
        from test_meal_discovery import meal

        query = {"sort": "target_distance", "targets": {"protein_g": 40}}
        rank = self.api.MenuStore._rank
        self.assertLess(
            rank(meal(protein_g=39), query), rank(meal(protein_g=50), query)
        )
        self.assertLess(
            rank(meal(protein_g=50), query), rank(meal(protein_g=None), query)
        )
