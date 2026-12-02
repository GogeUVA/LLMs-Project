"""Issue #39: greetings must not implicitly request a meal recommendation."""

import json
import unittest
from unittest.mock import AsyncMock

from authenticated_client import AuthenticatedTestClient as TestClient

from app import meal_requests
from app.groq_interpreter import InterpreterUnavailable
from app.main import app

MEAL = {
    "id": "fixture-bowl",
    "name": "Fixture bowl",
    "location": "Fixture Dining",
    "nutrition": {"protein_g": 30},
    "provenance": {"protein_g": {"kind": "documented"}},
}


class GreetingIntentTests(unittest.TestCase):
    def setUp(self):
        self.interpret = AsyncMock(return_value={})
        self.recommend = AsyncMock(return_value={"meal_id": MEAL["id"]})
        for getter, dependency in (
            (meal_requests.get_interpreter, lambda: self.interpret),
            (meal_requests.get_recommender, lambda: self.recommend),
            (meal_requests.get_menu, lambda: [MEAL]),
        ):
            app.dependency_overrides[getter] = dependency
            self.addCleanup(app.dependency_overrides.pop, getter)

    def submit(self, text="Hi", *, stream=False, **fields):
        # A fresh client per submission represents independent page sessions.
        with TestClient(app) as client:
            response = client.post(
                "/api/requests/interpret",
                json={"text": text, "recommend": True, **fields},
                headers={"Accept": "application/x-ndjson"} if stream else {},
            )
        self.assertEqual(response.status_code, 200)
        return response

    def assert_invites_meal_request(self, reply):
        self.assertEqual(reply["status"], "needs_clarification")
        self.assertNotIn("meal", reply)
        self.assertTrue(reply["clarifications"])
        self.assertEqual(reply["clarifications"][0]["field"], "goal")
        self.assertIn("meal", reply["clarifications"][0]["question"].casefold())
        self.assertNotIn("goal", reply["constraints"])

    def test_us39_greeting_variants_ask_for_meal_details_without_provider_calls(self):
        for text in [
            "Hi",
            "hi",
            "  HI!  ",
            "Hello.",
            "hey there",
            "Hi there!",
            "Good morning",
            "good afternoon!",
            "Good evening",
            "hello 👋",
            "👋",
        ]:
            with self.subTest(text=text):
                self.assert_invites_meal_request(self.submit(text).json())
        self.interpret.assert_not_awaited()
        self.recommend.assert_not_awaited()

    def test_us39_independent_page_sessions_do_not_depend_on_model_interpretation(self):
        self.interpret.side_effect = [
            {"goal": "lunch"},
            {
                "clarifications": [
                    {"field": "goal", "question": "What meal are you looking for?"}
                ]
            },
        ]
        replies = [self.submit().json(), self.submit().json()]
        for reply in replies:
            self.assert_invites_meal_request(reply)
        self.assertEqual(replies[0], replies[1])
        self.interpret.assert_not_awaited()
        self.recommend.assert_not_awaited()

    def test_us39_saved_dietary_needs_do_not_turn_a_greeting_into_a_meal_request(self):
        dietary = {
            "allergies": ["peanut"],
            "restrictions": ["vegan"],
            "preferences": [],
            "dislikes": [],
        }
        reply = self.submit(dietary=dietary).json()
        self.assert_invites_meal_request(reply)
        self.assertEqual(reply["constraints"]["dietary"], dietary)
        self.interpret.assert_not_awaited()
        self.recommend.assert_not_awaited()

    def test_us39_greeting_after_a_meal_turn_does_not_recommend_another_meal(self):
        reply = self.submit(
            "Hi!", history=[{"text": "Find a protein bowl", "questions": []}]
        ).json()
        self.assert_invites_meal_request(reply)
        self.recommend.assert_not_awaited()

    def test_us39_streaming_returns_a_clarification_instead_of_a_meal(self):
        events = [
            json.loads(line) for line in self.submit(stream=True).text.splitlines()
        ]
        self.assertEqual(events[0]["type"], "progress")
        self.assertEqual(events[-1]["type"], "reply")
        self.assert_invites_meal_request(events[-1]["reply"])
        self.recommend.assert_not_awaited()

    def test_us39_greeting_is_usable_even_when_the_model_is_unavailable(self):
        self.interpret.side_effect = InterpreterUnavailable()
        self.assert_invites_meal_request(self.submit().json())
        self.interpret.assert_not_awaited()

    def test_us39_greeting_with_meal_intent_and_broad_requests_still_recommend(self):
        for text in [
            "Hi, find me lunch",
            "Hello! I'd like a chicken salad",
            "Hey, surprise me with a meal",
            "high protein",
            "Just pick something to eat",
            "Good morning, breakfast please",
        ]:
            with self.subTest(text=text):
                self.interpret.reset_mock()
                self.recommend.reset_mock()
                self.interpret.return_value = {"goal": "a meal"}
                reply = self.submit(text).json()
                self.assertEqual(reply["status"], "recommended")
                self.assertEqual(reply["meal"]["id"], MEAL["id"])
                self.interpret.assert_awaited_once()
                self.recommend.assert_awaited_once()

    def test_us39_short_clarification_answers_continue_through_interpretation(self):
        for text in ["chicken", "yes", "no", "Newcomb"]:
            with self.subTest(text=text):
                self.interpret.reset_mock()
                self.interpret.return_value = {"goal": "lunch"}
                reply = self.submit(
                    text,
                    recommend=False,
                    history=[
                        {"text": "Find lunch", "questions": ["Which meal or location?"]}
                    ],
                ).json()
                self.assertEqual(reply["status"], "ready")
                self.interpret.assert_awaited_once()
        self.recommend.assert_not_awaited()
