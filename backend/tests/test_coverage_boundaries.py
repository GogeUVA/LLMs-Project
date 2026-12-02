"""Issue #37: transport, schema and request failure regression coverage."""

import json
import unittest
from datetime import UTC, datetime
from unittest.mock import AsyncMock, patch

import httpx
from authenticated_client import AuthenticatedTestClient as TestClient
from fastapi import HTTPException
from pydantic import ValidationError
from starlette.requests import Request

from app import food_search, groq_interpreter, meal_requests, recommendations
from app.dietary import DietaryRequirements, check_dietary
from app.main import app
from app.meal_constraints import _window_instant
from app.nutrition_goals import GoalRequest, calculate_goals
from app.usda_foods import fetch_usda


class ProviderBoundaryTests(unittest.IsolatedAsyncioTestCase):
    async def test_us37_groq_serializes_schema_history_and_saved_needs(self):
        with patch.object(
            groq_interpreter, "request_structured_groq", new_callable=AsyncMock
        ) as send:
            send.return_value = '{"goal":"lunch"}'
            result = await groq_interpreter.interpret_with_groq(
                "chicken",
                DietaryRequirements(allergies=["peanut"]),
                schema={"type": "object"},
                history=[
                    {"text": "lunch", "questions": ["Chicken or tofu?", "Where?"]},
                    {"text": "at the Shack", "questions": []},
                ],
            )
        self.assertEqual(json.loads(result), {"goal": "lunch"})
        messages, schema, name = send.call_args.args
        self.assertEqual(name, "meal_request")
        self.assertEqual(schema, {"type": "object"})
        self.assertIn('"peanut"', messages[1]["content"])
        self.assertEqual(
            messages[3], {"role": "assistant", "content": "Chicken or tofu?\nWhere?"}
        )
        self.assertEqual(messages[-1], {"role": "user", "content": "chicken"})

    async def test_us37_groq_transport_validates_responses_and_sanitizes_errors(self):
        request = httpx.Request("POST", "https://fixture.invalid")
        for response, expected in [
            (
                httpx.Response(
                    200,
                    json={"choices": [{"message": {"content": "{}"}}]},
                    request=request,
                ),
                None,
            ),
            (
                httpx.Response(200, json={"choices": []}, request=request),
                groq_interpreter.InvalidInterpretation,
            ),
            (
                httpx.Response(
                    200,
                    json={"choices": [{"message": {"content": None}}]},
                    request=request,
                ),
                groq_interpreter.InvalidInterpretation,
            ),
            (
                httpx.Response(200, text="bad json", request=request),
                groq_interpreter.InvalidInterpretation,
            ),
            (
                httpx.Response(429, request=request),
                groq_interpreter.InterpreterUnavailable,
            ),
            (
                httpx.ReadTimeout("private diagnostic"),
                groq_interpreter.InterpreterTimeout,
            ),
            (
                httpx.ConnectError("private diagnostic"),
                groq_interpreter.InterpreterUnavailable,
            ),
        ]:
            with (
                self.subTest(expected=expected),
                patch.dict("os.environ", {"GROQ_API_KEY": "fixture-key"}),
                patch.object(groq_interpreter.httpx, "AsyncClient") as factory,
            ):
                client = factory.return_value.__aenter__.return_value
                client.post = AsyncMock(
                    side_effect=response if isinstance(response, Exception) else None,
                    return_value=response,
                )
                schema = {
                    "type": "object",
                    "properties": {
                        "rows": {
                            "type": "array",
                            "items": {
                                "anyOf": [
                                    {
                                        "type": "object",
                                        "properties": {
                                            "name": {"type": "string", "default": "x"}
                                        },
                                    },
                                    {"type": "null"},
                                ]
                            },
                        }
                    },
                }
                if expected:
                    with self.assertRaises(expected):
                        await groq_interpreter.request_structured_groq(
                            [], schema, "fixture"
                        )
                else:
                    self.assertEqual(
                        await groq_interpreter.request_structured_groq(
                            [], schema, "fixture"
                        ),
                        "{}",
                    )
                    payload = client.post.call_args.kwargs["json"]
                    nested = payload["response_format"]["json_schema"]["schema"][
                        "properties"
                    ]["rows"]["items"]["anyOf"][0]
                    self.assertEqual(nested["required"], ["name"])
                    self.assertFalse(nested["additionalProperties"])
                    self.assertNotIn("default", nested["properties"]["name"])
        with (
            patch.dict("os.environ", {}, clear=True),
            self.assertRaises(groq_interpreter.InterpreterUnavailable),
        ):
            await groq_interpreter.request_structured_groq([], {}, "fixture")

    async def test_us37_usda_rejects_invalid_paths_and_non_object_payloads(self):
        with self.assertRaises(HTTPException) as error:
            await fetch_usda("../../secrets")
        self.assertEqual(error.exception.status_code, 400)
        with patch.dict("os.environ", {"USDA_API_KEY": "fixture-key"}):
            with self.assertRaises(HTTPException) as error:
                await fetch_usda(
                    "food/1",
                    transport=httpx.MockTransport(
                        lambda _: httpx.Response(200, json=[])
                    ),
                )
            self.assertEqual(error.exception.status_code, 502)

    async def test_us37_recommender_supplies_correction_context(self):
        with patch.object(
            recommendations,
            "request_structured_groq",
            new_callable=AsyncMock,
            return_value='{"meal_id":"fixture"}',
        ) as send:
            result = await recommendations.recommend_with_groq(
                request_text="lunch",
                constraints=meal_requests.Constraints(),
                menu=[{"id": "fixture"}],
                original_request_text="original",
                validation_errors=[{"code": "NOT_FOUND"}],
            )
        self.assertEqual(json.loads(result)["meal_id"], "fixture")
        context = json.loads(send.call_args.args[0][1]["content"])
        self.assertEqual(context["original_request"], "original")
        self.assertEqual(context["validation_errors"], [{"code": "NOT_FOUND"}])
        self.assertIs(
            recommendations.get_recommender(), recommendations.recommend_with_groq
        )

    async def test_us37_request_dependency_and_missing_menu(self):
        http_request = Request({"type": "http", "headers": []})
        self.assertEqual(
            await meal_requests.get_menu(
                meal_requests.MealRequest(text="lunch"), http_request
            ),
            [],
        )
        store = AsyncMock()
        store.legacy_menu.return_value = [{"id": "fixture"}]
        with patch.object(meal_requests, "get_discovery_store", return_value=store):
            self.assertEqual(
                await meal_requests.get_menu(
                    meal_requests.MealRequest(text="lunch", recommend=True),
                    http_request,
                ),
                [{"id": "fixture"}],
            )
            store.legacy_menu.side_effect = ValueError
            self.assertIsNone(
                await meal_requests.get_menu(
                    meal_requests.MealRequest(text="lunch", recommend=True),
                    http_request,
                )
            )
        interpreter = meal_requests.get_interpreter()
        self.assertIs(interpreter.func, groq_interpreter.interpret_with_groq)
        events = [
            event
            async for event in meal_requests.reply_to_request(
                meal_requests.MealRequest(text="lunch", recommend=True),
                AsyncMock(return_value={}),
                AsyncMock(),
                None,
            )
        ]
        self.assertEqual(events[0].reason, "model_unavailable")

    async def test_us37_interpreter_provider_errors_return_safe_http_errors(self):
        for error, status in [
            (groq_interpreter.InterpreterUnavailable(), 503),
            (groq_interpreter.InvalidInterpretation(), 502),
        ]:
            with (
                self.subTest(status=status),
                self.assertRaises(HTTPException) as caught,
            ):
                await meal_requests.review_request(
                    meal_requests.MealRequest(text="lunch"),
                    AsyncMock(side_effect=error),
                )
            self.assertEqual(caught.exception.status_code, status)

    async def test_us37_stream_reports_corrections_errors_and_empty_pipeline(self):
        async def corrections(*args):
            yield "correcting"

        with patch.object(meal_requests, "reply_to_request", corrections):
            events = [
                json.loads(line)
                async for line in meal_requests.stream_review(
                    meal_requests.MealRequest(text="lunch"),
                    AsyncMock(),
                    AsyncMock(),
                    [],
                )
            ]
            self.assertEqual(events[-1], {"type": "progress", "stage": "correcting"})
            with self.assertRaises(HTTPException) as caught:
                await meal_requests.interpret_request(
                    meal_requests.MealRequest(text="lunch"),
                    Request({"type": "http", "headers": []}),
                    AsyncMock(),
                    AsyncMock(),
                    [],
                )
            self.assertEqual(caught.exception.status_code, 502)
        events = [
            json.loads(line)
            async for line in meal_requests.stream_review(
                meal_requests.MealRequest(text="lunch"),
                AsyncMock(side_effect=groq_interpreter.InterpreterUnavailable()),
                AsyncMock(),
                [],
            )
        ]
        self.assertEqual(events[-1], {"type": "error", "status": 503})

    async def test_us37_recommendation_recovers_from_invalid_provider_payload(self):
        meal = {
            "id": "fixture",
            "name": "Fixture meal",
            "location": "Fixture dining",
            "nutrition": {"calories_kcal": 450},
            "provenance": {"calories_kcal": {"kind": "documented"}},
        }
        model = AsyncMock(
            side_effect=[
                groq_interpreter.InvalidInterpretation(),
                {"meal_id": "fixture"},
            ]
        )
        events = [
            event
            async for event in recommendations.recommend_meal(
                request_text="lunch",
                original_request_text="lunch",
                constraints=meal_requests.Constraints(nutrition={"max_calories": 500}),
                menu=[meal],
                recommender=model,
                unsupported_details=[],
                excluded_meal_ids=[],
            )
        ]
        self.assertEqual(events[0], "correcting")
        self.assertIn("450 kcal", events[-1].explanation)
        unavailable = AsyncMock(side_effect=groq_interpreter.InterpreterUnavailable())
        events = [
            event
            async for event in recommendations.recommend_meal(
                request_text="lunch",
                original_request_text="lunch",
                constraints=meal_requests.Constraints(),
                menu=[meal],
                recommender=unavailable,
                unsupported_details=[],
                excluded_meal_ids=[],
            )
        ]
        self.assertEqual(events[-1].reason, "model_unavailable")
        with patch.object(
            recommendations, "load_documented_menu", return_value=[meal]
        ) as load:
            self.assertEqual(recommendations.load_menu(), [meal])
            load.assert_called_once_with(recommendations.MENU_PATH)


class DataBoundaryTests(unittest.TestCase):
    def test_us37_malformed_dietary_fields_do_not_hide_allergen_conflicts(self):
        result = check_dietary(
            DietaryRequirements(allergies=["peanut"]),
            {"ingredients": 42, "allergens": ["peanut"], "dietary": []},
        )
        self.assertEqual(result.status, "conflict")
        self.assertIn("ALLERGEN_CONFLICT", [e.code for e in result.errors])

    def test_us37_window_times_reject_wrong_types_and_malformed_values(self):
        for value in [None, 123, "not-a-date", "2026-01-01T12:00:00"]:
            with self.subTest(value=value):
                self.assertIsNone(_window_instant(value))
        self.assertEqual(
            _window_instant("2026-01-01T12:00:00Z"),
            datetime(2026, 1, 1, 12, tzinfo=UTC),
        )

    def test_us37_goal_mode_rejects_missing_or_conflicting_inputs(self):
        for data in [{"mode": "estimate"}, {"mode": "custom", "calories_kcal": 2000}]:
            with self.subTest(data=data), self.assertRaises(ValidationError):
                GoalRequest.model_validate(data)
        request = GoalRequest.model_validate(
            {
                "mode": "estimate",
                "survey": {
                    "age": 18,
                    "sex": "male",
                    "height_inches": 96,
                    "weight_lbs": 1000,
                    "activity": "active",
                    "goal": "gain",
                },
            }
        )
        with self.assertRaises(HTTPException) as caught:
            calculate_goals(request)
        self.assertEqual(caught.exception.status_code, 422)

    def test_us37_food_normalization_ignores_unusable_portions_and_rows(self):
        result = food_search.normalize_food(
            {
                "fdcId": 1,
                "description": "Fixture",
                "dataType": "Foundation",
                "foodNutrients": [None, {"nutrient": "bad"}],
                "foodPortions": [
                    {"gramWeight": 10},
                    {"gramWeight": 20, "portionDescription": "x" * 500},
                    {"gramWeight": 100, "portionDescription": "100 g"},
                    {"gramWeight": 100, "portionDescription": "100 g"},
                ],
            }
        )
        self.assertEqual(len(result["portions"]), 3)
        self.assertTrue(
            all(p["nutrients"]["calories_kcal"] is None for p in result["portions"])
        )

    def test_us37_food_search_rejects_invalid_payloads_and_skips_invalid_rows(self):
        client = TestClient(app)
        with patch.object(
            food_search,
            "fetch_usda",
            new_callable=AsyncMock,
            return_value={"foods": None},
        ):
            self.assertEqual(client.get("/api/foods/search?q=fixture").status_code, 502)
        row = {"fdcId": 1, "description": "Fixture", "dataType": "Foundation"}
        with patch.object(
            food_search,
            "fetch_usda",
            new_callable=AsyncMock,
            return_value={"foods": [None, {}, row, row], "totalPages": 2},
        ):
            response = client.get("/api/foods/search?q=fixture")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(len(response.json()["foods"]), 1)
            self.assertTrue(response.json()["has_more"])


class ExhaustedPipelineTests(unittest.IsolatedAsyncioTestCase):
    async def test_us37_timeout_and_no_match_generators_finish_cleanly(self):
        with self.assertRaises(HTTPException) as caught:
            await meal_requests.review_request(
                meal_requests.MealRequest(text="lunch"),
                AsyncMock(side_effect=groq_interpreter.InterpreterTimeout()),
            )
        self.assertEqual(caught.exception.status_code, 504)
        meal = {"id": "fixture", "name": "Fixture", "location": "Dining"}
        for menu, model, reason in [
            ([], AsyncMock(), "no_match"),
            (
                [meal],
                AsyncMock(side_effect=groq_interpreter.InterpreterTimeout()),
                "timeout",
            ),
        ]:
            events = [
                event
                async for event in recommendations.recommend_meal(
                    request_text="lunch",
                    original_request_text="lunch",
                    constraints=meal_requests.Constraints(),
                    menu=menu,
                    recommender=model,
                    unsupported_details=[],
                    excluded_meal_ids=[],
                )
            ]
            self.assertEqual(len(events), 1)
            self.assertEqual(events[0].reason, reason)
