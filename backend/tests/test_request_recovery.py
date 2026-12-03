"""Request parsing and recovery contracts for #44."""

import unittest
from unittest.mock import AsyncMock, patch

import httpx
from test_meal_discovery import meal, results

from app import groq_interpreter, meal_discovery


class RequestRecoveryTests(unittest.IsolatedAsyncioTestCase):
    async def test_us56_vegetarian_and_vegan_requests_work_with_common_spelling_variants(
        self,
    ):
        for word, restriction in [
            ("vegetarian", "vegetarian"),
            ("vegeritian", "vegetarian"),
            ("vegitarian", "vegetarian"),
            ("vegeterian", "vegetarian"),
            ("vegetarin", "vegetarian"),
            ("vegitarean", "vegetarian"),
            ("vegan", "vegan"),
            ("vegen", "vegan"),
            ("vagan", "vegan"),
        ]:
            with self.subTest(word=word):
                self.store.search.return_value = results(
                    [meal(dietary={restriction: True})]
                )
                reply = await self.ask(f"find something {word}")
                self.assertEqual(reply["status"], "recommended")
                self.assertEqual(
                    self.store.search.call_args.args[0]["restrictions"], [restriction]
                )
        self.interpreter.assert_not_awaited()

    async def test_us56_food_type_changes_do_not_drop_diet_or_other_nutrient_requirements(
        self,
    ):
        state = {
            "intent": {
                "restrictions": ["vegan", "gluten-free"],
                "targets": {"carbs_g": 20},
            }
        }
        for text, category in [
            ("I'd like a salad", "salad"),
            ("Please suggest a bowl", "bowl"),
            ("Give me a sandwich option", "sandwich"),
            ("Could I have a snack", "snack"),
        ]:
            with self.subTest(text=text):
                self.store.search.return_value = results(
                    [
                        meal(
                            kind="snack" if category == "snack" else "meal",
                            category=category,
                            dietary={"vegan": True, "gluten-free": True},
                        )
                    ]
                )
                reply = await self.ask(text, state)
                self.assertEqual(reply["status"], "recommended")
                query = self.store.search.call_args.args[0]
                self.assertEqual(query["restrictions"], ["vegan", "gluten-free"])
                self.assertEqual(query["targets"], {"carbs_g": 20})
        self.interpreter.assert_not_awaited()

    async def test_us56_diet_change_preserves_independent_gluten_and_halal_requirements(
        self,
    ):
        self.store.search.return_value = results(
            [meal(dietary={"vegan": True, "gluten-free": True, "halal": True})]
        )
        reply = await self.ask(
            "I would like something vegan",
            {"intent": {"restrictions": ["vegetarian", "gluten-free", "halal"]}},
        )
        self.assertEqual(reply["status"], "recommended")
        self.assertEqual(
            set(self.store.search.call_args.args[0]["restrictions"]),
            {"vegan", "gluten-free", "halal"},
        )

    async def test_us56_ordinary_vegetable_words_do_not_become_diet_constraints(self):
        for text in (
            "find vegetation",
            "find vegetables",
            "find a vegetable bowl",
            "find vegosian",
        ):
            with self.subTest(text=text):
                self.assertIsNone(
                    meal_discovery.fast_intent(text, meal_discovery.SearchState())
                )

    async def test_us56_incompatible_units_and_ambiguous_overlap_are_not_guessed(self):
        for text in (
            "a snack with 20 grams of calories",
            "a snack with 20 kcal protein",
            "protein 20 grams of carbs",
        ):
            with self.subTest(text=text):
                self.assertIsNone(
                    meal_discovery.fast_intent(text, meal_discovery.SearchState())
                )
        intent = meal_discovery.fast_intent(
            "a drink with exactly 20 grams of carbs", meal_discovery.SearchState()
        )
        self.assertEqual(
            intent.ranges["carbs_g"],
            {"min": 20, "max": 20, "min_exclusive": False, "max_exclusive": False},
        )

    async def test_us56_invalid_numeric_state_never_reaches_the_database(self):
        self.interpreter.return_value = {
            "ranges": {"protein_g": {"min": 40, "max": 20}}
        }
        reply = await self.ask("something unusual")
        self.assertEqual(reply["reason"], "interpretation_failed")
        self.assertEqual(self.interpreter.await_count, 2)
        reply = await self.ask("a drink with 2000000000 grams of protein")
        self.assertEqual(reply["reason"], "interpretation_failed")
        self.store.search.assert_not_awaited()

    async def asyncSetUp(self):
        self.store = AsyncMock()
        self.store.context.return_value = {"dietary": {}, "remaining": {}}
        self.store.search.return_value = results(
            [
                meal(
                    "drink",
                    item_name="Fruit Smoothie",
                    kind="beverage",
                    category="drink",
                    carbs_g=20,
                ),
            ]
        )
        self.interpreter = AsyncMock()

    async def ask(self, text, state=None):
        return await meal_discovery.discover(
            text=text, state=state, store=self.store, interpreter=self.interpreter
        )

    async def test_us56_bare_nutrient_amounts_are_soft_targets_across_wording_and_units(
        self,
    ):
        for text, field, value in [
            ("help me find something sweet with 20 grams of carbs", "carbs_g", 20),
            ("something with 30g protein", "protein_g", 30),
            ("protein around 30 grams", "protein_g", 30),
            ("a drink with carbs: 20 g", "carbs_g", 20),
            ("please give me something with 10 grams of fat", "fat_g", 10),
            ("a snack with 200 calories", "calories_kcal", 200),
            ("something under 1 g sodium", "sodium_mg", None),
            ("around 400 mg of protein", "protein_g", 0.4),
        ]:
            with self.subTest(text=text):
                intent = meal_discovery.fast_intent(text, meal_discovery.SearchState())
                self.assertIsNotNone(intent)
                if value is None:
                    self.assertEqual(
                        intent.ranges[field], {"max": 1000, "max_exclusive": True}
                    )
                else:
                    self.assertEqual(intent.targets[field], value)
                    self.assertNotIn(field, intent.ranges)

    async def test_us56_polite_category_followups_preserve_sweet_carbs_and_other_constraints(
        self,
    ):
        first = await self.ask("help me find something sweet with 20 grams of carbs")
        self.assertNotEqual(first["status"], "recommendation_failed")
        state = first["state"]
        state["excluded_ids"] = []
        state["awaiting"] = "location"
        for text in (
            "I would like a drink",
            "A drink",
            "Please give me a drink option",
            "Could I have a beverage?",
            "I'd like a drink please",
        ):
            with self.subTest(text=text):
                reply = await self.ask(text, state)
                self.assertEqual(reply["status"], "recommended")
                query = self.store.search.call_args.args[0]
                self.assertEqual(query["category"], "drink")
                self.assertNotIn("location", query)
                self.assertEqual(query["food_style"], "sweet")
                self.assertEqual(query["targets"], {"carbs_g": 20})
        self.interpreter.assert_not_awaited()

    async def test_us56_provider_failures_are_not_presented_as_missing_user_information(
        self,
    ):
        for error, reason in [
            (groq_interpreter.InterpreterUnavailable(), "model_unavailable"),
            (groq_interpreter.InterpreterTimeout(), "timeout"),
        ]:
            with self.subTest(reason=reason):
                self.interpreter.side_effect = error
                reply = await self.ask("something creamy with 20 grams of carbs")
                self.assertEqual(reply["status"], "recommendation_failed")
                self.assertEqual(reply["reason"], reason)
                self.assertNotIn("message", reply)
                self.assertEqual(
                    reply["state"]["pending_messages"],
                    ["something creamy with 20 grams of carbs"],
                )
                self.assertEqual(reply["state"]["intent"]["targets"], {"carbs_g": 20})
        self.store.search.assert_not_awaited()

    async def test_us56_malformed_outputs_have_one_bounded_retry_and_safe_recovery(
        self,
    ):
        for invalid in ("not json", {"sort": "private-password"}, ["wrong shape"]):
            with self.subTest(invalid=invalid):
                self.interpreter.reset_mock()
                self.interpreter.return_value = invalid
                reply = await self.ask("something creamy")
                self.assertEqual(reply["reason"], "interpretation_failed")
                self.assertEqual(self.interpreter.await_count, 2)
                self.assertNotIn("private-password", str(reply))
                self.assertEqual(
                    reply["state"]["pending_messages"], ["something creamy"]
                )
        self.store.search.assert_not_awaited()

    async def test_us56_valid_second_interpretation_can_continue_without_asking_again(
        self,
    ):
        self.interpreter.side_effect = [
            groq_interpreter.InvalidInterpretation(),
            {"category": "drink", "scope": "item"},
        ]
        reply = await self.ask("something creamy")
        self.assertEqual(reply["status"], "recommended")
        self.assertEqual(self.interpreter.await_count, 2)
        self.assertEqual(reply["state"]["pending_messages"], [])

    async def test_us56_unresolved_original_request_is_included_with_the_followup(self):
        original = "A creamy drink without cashews"
        self.interpreter.side_effect = groq_interpreter.InterpreterUnavailable()
        first = await self.ask(original)
        self.interpreter.side_effect = None
        self.interpreter.return_value = {
            "category": "drink",
            "scope": "item",
            "allergies": ["cashew"],
        }
        second = await self.ask("A drink", first["state"])
        interpreted_text = self.interpreter.call_args.args[0]
        self.assertIn(original, interpreted_text)
        self.assertIn("A drink", interpreted_text)
        self.assertNotEqual(second["status"], "recommended")
        self.assertEqual(self.store.search.call_args.args[0]["allergies"], ["cashew"])

    async def test_us56_supported_followup_does_not_bypass_unresolved_requirements(
        self,
    ):
        self.interpreter.side_effect = groq_interpreter.InterpreterUnavailable()
        first = await self.ask("A creamy drink without cashews")
        second = await self.ask("A drink", first["state"])
        self.assertEqual(second["reason"], "model_unavailable")
        self.assertEqual(len(second["state"]["pending_messages"]), 2)
        self.store.search.assert_not_awaited()

    async def test_us56_old_pending_requests_can_recover_through_the_shared_parser(
        self,
    ):
        reply = await self.ask(
            "I would like a drink",
            {
                "intent": {"food_style": "sweet"},
                "pending_messages": [
                    "help me find something sweet with 20 grams of carbs"
                ],
            },
        )
        self.assertEqual(reply["status"], "recommended")
        self.assertEqual(reply["state"]["pending_messages"], [])
        self.assertEqual(
            self.store.search.call_args.args[0]["targets"], {"carbs_g": 20}
        )
        self.interpreter.assert_not_awaited()

    async def test_us56_conflicting_numeric_limits_get_specific_feedback_without_search(
        self,
    ):
        reply = await self.ask("a drink under 10 g carbs and over 30 g carbs")
        self.assertEqual(reply["status"], "needs_clarification")
        self.assertIn("conflict", reply["message"].lower())
        self.store.search.assert_not_awaited()

    async def test_us56_pending_context_is_bounded_and_is_not_silently_truncated(self):
        state = {"pending_messages": ["unresolved request"] * 6}
        reply = await self.ask("A drink", state)
        self.assertEqual(reply["reason"], "interpretation_failed")
        self.assertEqual(reply["state"]["pending_messages"], state["pending_messages"])
        self.interpreter.assert_not_awaited()
        self.store.search.assert_not_awaited()


class ProviderOutputFailureTests(unittest.IsolatedAsyncioTestCase):
    def test_us56_provider_schema_preserves_nullable_single_value_enums(self):
        schema = groq_interpreter._strict_schema(meal_discovery.intent_schema())
        style = schema["properties"]["food_style"]
        self.assertEqual(style["type"], ["string", "null"])
        self.assertEqual(style["enum"], ["sweet", None])
        self.assertNotIn("const", style)
        self.assertNotIn("anyOf", style)
        self.assertEqual(schema["properties"]["location"]["type"], ["string", "null"])

    async def test_us56_malformed_provider_error_bodies_are_safe_unavailable_responses(
        self,
    ):
        for content in (b"not-json", b"[]", b'{"error":null}'):
            with self.subTest(content=content):
                client = httpx.AsyncClient(
                    transport=httpx.MockTransport(
                        lambda request, body=content: httpx.Response(400, content=body)
                    )
                )
                with (
                    patch.dict("os.environ", {"GROQ_API_KEY": "fixture"}),
                    patch.object(
                        groq_interpreter.httpx, "AsyncClient", return_value=client
                    ),
                    self.assertRaises(groq_interpreter.InterpreterUnavailable),
                ):
                    await groq_interpreter.request_structured_groq([], {}, "fixture")

    async def test_us56_provider_schema_rejection_is_an_invalid_output_not_an_outage(
        self,
    ):
        client = httpx.AsyncClient(
            transport=httpx.MockTransport(
                lambda request: httpx.Response(
                    400,
                    json={
                        "error": {
                            "code": "json_validate_failed",
                            "message": "private provider details",
                        }
                    },
                )
            )
        )
        with (
            patch.dict("os.environ", {"GROQ_API_KEY": "fixture"}),
            patch.object(groq_interpreter.httpx, "AsyncClient", return_value=client),
            self.assertRaises(groq_interpreter.InvalidInterpretation),
        ):
            await groq_interpreter.request_structured_groq([], {}, "fixture")
