import json
import unittest
from unittest.mock import AsyncMock, patch

from authenticated_client import AuthenticatedTestClient
from fastapi.testclient import TestClient

from app import meal_requests
from app.main import app


class DiscoveryApiTests(unittest.TestCase):
    def test_us56_new_discovery_path_streams_progress_and_validated_results(self):
        store = AsyncMock()
        store.context.return_value = {"dietary": {}, "remaining": {}}
        store.search.return_value = {
            "import_id": "v1",
            "distinct_count": 0,
            "variant_count": 0,
            "candidates": [],
            "facets": {},
        }
        with patch.object(meal_requests, "get_discovery_store", return_value=store):
            response = AuthenticatedTestClient(app).post(
                "/api/requests/interpret",
                json={
                    "text": "Find a meal on Grounds.",
                    "recommend": True,
                    "discovery": True,
                },
                headers={"Accept": "application/x-ndjson"},
            )
        self.assertEqual(response.status_code, 200)
        events = [json.loads(line) for line in response.text.splitlines()]
        self.assertEqual(events[0]["type"], "progress")
        self.assertEqual(events[-1]["reply"]["status"], "needs_clarification")
        self.assertIn("state", events[-1]["reply"])
        store.search.assert_awaited_once()

    def test_us56_new_discovery_json_keeps_structured_state_and_auth_boundary(self):
        store = AsyncMock()
        with patch.object(meal_requests, "get_discovery_store", return_value=store):
            response = AuthenticatedTestClient(app).post(
                "/api/requests/interpret", json={"text": "Hi", "discovery": True}
            )
        self.assertEqual(response.status_code, 200)
        self.assertIn("state", response.json())
        store.search.assert_not_awaited()
        response = TestClient(app).post(
            "/api/requests/interpret", json={"text": "Hi", "discovery": True}
        )
        self.assertEqual(response.status_code, 401)

    def test_us56_configuration_errors_are_reported_without_internal_details(self):
        from fastapi import HTTPException

        with patch.object(
            meal_requests,
            "get_discovery_store",
            side_effect=HTTPException(503, "private config"),
        ):
            response = AuthenticatedTestClient(app).post(
                "/api/requests/interpret",
                json={"text": "Find a meal", "discovery": True},
            )
        self.assertEqual(response.json()["status"], "recommendation_failed")
        self.assertNotIn("private", response.text)
