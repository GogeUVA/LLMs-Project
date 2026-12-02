"""Issue #41: core APIs require a server-verified Supabase user session."""

import unittest
from unittest.mock import AsyncMock, patch

import httpx
from fastapi.testclient import TestClient

from app import food_search, meal_requests
from app.main import app

USER_ID = "b6bc8d63-ce1a-4bb4-80d8-a00ee5d7da01"
AUTH_URL = "https://fixture-project.supabase.co/auth/v1/user"
MEAL = {"id": "fixture-bowl", "name": "Fixture bowl", "location": "Fixture Dining"}
GOALS = {
    "mode": "custom",
    "calories_kcal": 2000,
    "micronutrients": {
        "calcium_mg": 1000,
        "iron_mg": 8,
        "potassium_mg": 3400,
        "vitamin_d_mcg": 15,
    },
}


class AuthenticatedAccessTests(unittest.TestCase):
    def setUp(self):
        self.interpret = AsyncMock(return_value={"goal": "lunch"})
        self.recommend = AsyncMock(return_value={"meal_id": MEAL["id"]})
        for getter, dependency in (
            (meal_requests.get_interpreter, lambda: self.interpret),
            (meal_requests.get_recommender, lambda: self.recommend),
            (meal_requests.get_menu, lambda: [MEAL]),
        ):
            app.dependency_overrides[getter] = dependency
            self.addCleanup(app.dependency_overrides.pop, getter)
        self.food = AsyncMock(return_value={"foods": [], "totalPages": 0})
        patcher = patch.object(food_search, "fetch_usda", self.food)
        patcher.start()
        self.addCleanup(patcher.stop)
        config = patch.dict(
            "os.environ",
            {
                "SUPABASE_URL": "https://fixture-project.supabase.co",
                "SUPABASE_PUBLISHABLE_KEY": "fixture-publishable-key",
            },
        )
        config.start()
        self.addCleanup(config.stop)
        factory = patch("httpx.AsyncClient")
        self.client_factory = factory.start()
        self.addCleanup(factory.stop)
        self.auth_client = self.client_factory.return_value.__aenter__.return_value
        self.auth_client.get = AsyncMock(
            return_value=self.auth_response(
                200, {"id": USER_ID, "aud": "authenticated", "role": "authenticated"}
            )
        )

    @staticmethod
    def auth_response(status, payload):
        return httpx.Response(
            status, json=payload, request=httpx.Request("GET", AUTH_URL)
        )

    def request(
        self,
        method="POST",
        path="/api/requests/interpret",
        *,
        token=None,
        body=None,
        stream=False,
    ):
        headers = {"Authorization": f"Bearer {token}"} if token is not None else {}
        if stream:
            headers["Accept"] = "application/x-ndjson"
        with TestClient(app) as client:
            return client.request(
                method,
                path,
                headers=headers,
                json=body
                if body is not None
                else {"text": "Find lunch", "recommend": True},
            )

    def test_us41_all_core_api_routes_reject_missing_sessions(self):
        for method, path, body in [
            (
                "POST",
                "/api/requests/interpret",
                {"text": "Find lunch", "recommend": True},
            ),
            ("POST", "/api/nutrition/goals/calculate", GOALS),
            ("GET", "/api/foods/search?q=banana", None),
            ("GET", "/api/foods/101", None),
        ]:
            with self.subTest(path=path):
                response = self.request(method, path, body=body)
                self.assertEqual(response.status_code, 401)
                self.assertEqual(response.headers.get("www-authenticate"), "Bearer")
        self.interpret.assert_not_awaited()
        self.recommend.assert_not_awaited()
        self.food.assert_not_awaited()
        self.auth_client.get.assert_not_awaited()

    def test_us41_streaming_is_rejected_before_any_progress_or_meal_is_sent(self):
        response = self.request(stream=True)
        self.assertEqual(response.status_code, 401)
        self.assertNotIn('"type": "progress"', response.text)
        self.interpret.assert_not_awaited()

    def test_us41_rejects_forged_expired_or_wrong_project_tokens(self):
        for status in [401, 403]:
            with self.subTest(status=status):
                self.auth_client.get.return_value = self.auth_response(
                    status, {"message": "private provider diagnostic"}
                )
                response = self.request(token="forged-or-expired-fixture-token")
                self.assertEqual(response.status_code, 401)
                self.assertNotIn("private provider diagnostic", response.text)
                self.assertNotIn("forged-or-expired-fixture-token", response.text)
        self.interpret.assert_not_awaited()
        self.recommend.assert_not_awaited()

    def test_us41_accepts_only_an_auth_server_verified_user(self):
        response = self.request(token="valid-fixture-user-token")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "recommended")
        self.auth_client.get.assert_awaited_once()
        args, kwargs = self.auth_client.get.call_args
        self.assertEqual(args[0], AUTH_URL)
        self.assertEqual(
            kwargs["headers"]["Authorization"], "Bearer valid-fixture-user-token"
        )
        self.assertEqual(kwargs["headers"]["apikey"], "fixture-publishable-key")
        self.recommend.assert_awaited_once()

    def test_us41_api_key_or_user_id_alone_is_not_an_authenticated_session(self):
        with TestClient(app) as client:
            for headers in [
                {"apikey": "fixture-publishable-key"},
                {"X-User-Id": USER_ID},
                {"Authorization": "Basic fixture"},
            ]:
                with self.subTest(headers=headers):
                    response = client.post(
                        "/api/requests/interpret",
                        json={"text": "Find lunch", "recommend": True},
                        headers=headers,
                    )
                    self.assertEqual(response.status_code, 401)
        self.interpret.assert_not_awaited()

    def test_us41_provider_errors_fail_closed_without_leaking_diagnostics(self):
        for error in [
            httpx.ReadTimeout("private network diagnostic"),
            httpx.ConnectError("private network diagnostic"),
        ]:
            with self.subTest(error=type(error).__name__):
                self.auth_client.get.side_effect = error
                response = self.request(token="valid-fixture-user-token")
                self.assertEqual(response.status_code, 503)
                self.assertNotIn("private network diagnostic", response.text)
        self.interpret.assert_not_awaited()

    def test_us41_missing_backend_configuration_fails_closed(self):
        with patch.dict("os.environ", {}, clear=True):
            response = self.request(token="valid-fixture-user-token")
        self.assertEqual(response.status_code, 503)
        self.interpret.assert_not_awaited()

    def test_us41_auth_response_must_contain_a_real_user_identity(self):
        for payload in [None, {}, {"id": "not-a-user-id"}]:
            with self.subTest(payload=payload):
                self.auth_client.get.return_value = self.auth_response(200, payload)
                response = self.request(token="valid-fixture-user-token")
                self.assertEqual(response.status_code, 503)
        self.interpret.assert_not_awaited()

    def test_us41_unavailable_or_redirected_auth_provider_fails_closed(self):
        for status in [302, 429, 500]:
            self.auth_client.get.return_value = self.auth_response(status, {})
            response = self.request(token="fixture-token")
            self.assertEqual(response.status_code, 503)
        self.interpret.assert_not_awaited()

    def test_us41_invalid_configuration_fails_safely_before_network_access(self):
        for url in [
            "https://[invalid",
            "https://example.com:bad",
            "http://example.com",
            "https://user:secret@example.com",
            "https://example.com/path",
        ]:
            with self.subTest(url=url), patch.dict("os.environ", {"SUPABASE_URL": url}):
                response = self.request(token="fixture-token")
                self.assertEqual(response.status_code, 503)
        self.auth_client.get.assert_not_awaited()

    def test_us41_health_remains_public_without_auth_or_provider_configuration(self):
        with patch.dict("os.environ", {}, clear=True), TestClient(app) as client:
            response = client.get("/api/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok"})
        self.auth_client.get.assert_not_awaited()
