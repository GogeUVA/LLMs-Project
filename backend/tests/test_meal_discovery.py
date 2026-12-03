"""Deterministic discovery and refinement contracts for #44."""

import importlib
import unittest
from unittest.mock import AsyncMock


def meal(id="meal-a", **fields):
    return {
        "id": id,
        "item_id": id,
        "location": "Cafe",
        "location_id": "cafe",
        "item_name": "Veg Bowl",
        "variant": "Regular",
        "kind": "meal",
        "category": "bowl",
        "serving_description": "1 bowl",
        "total_basis": "complete",
        "calories_kcal": 450,
        "protein_g": 30,
        "carbs_g": 50,
        "fat_g": 12,
        "nutrition_status": "unverified",
        "meal_exchange_status": "unknown",
        "dietary": {"vegetarian": True},
        "metadata_source": "https://example.invalid/menu",
        "allergens": None,
        "allergen_complete": False,
        "ingredients": None,
        "quality_warnings": [],
        **fields,
    }


def results(rows, count=None, facets=None):
    return {
        "import_id": "v1",
        "distinct_count": len(rows) if count is None else count,
        "variant_count": len(rows),
        "candidates": rows,
        "facets": facets or {"category": [], "location": []},
        "unknown_dietary_count": 0,
    }


class DiscoveryTests(unittest.IsolatedAsyncioTestCase):
    async def test_us56_help_with_sweet_protein_request_guides_type_then_location(self):
        self.store.context.return_value["locations"] = [{"name": "Cafe"}]
        self.store.search.return_value = results(
            [meal(item_name="French Toast", category="meal")],
            12,
            {
                "category": [
                    {"value": "meal", "count": 6},
                    {"value": "drink", "count": 6},
                ],
                "location": [],
            },
        )
        first = await self.ask(
            "Help me find something sweet on grounds with around 30 grams of protein"
        )
        self.assertEqual(first["status"], "needs_clarification")
        self.assertEqual(first["message"], "What type of meal sounds good?")
        self.assertEqual(
            [c["value"] for c in first["choices"]], ["meal", "drink", "any"]
        )
        self.assertEqual(first["state"]["intent"]["food_style"], "sweet")
        self.assertEqual(first["state"]["intent"]["targets"], {"protein_g": 30})
        self.assertEqual(first["state"]["intent"]["ranges"], {})
        self.store.search.return_value = results(
            [meal(item_name="French Toast", category="meal")],
            6,
            {
                "category": [{"value": "meal", "count": 6}],
                "location": [
                    {"value": "Cafe", "count": 3},
                    {"value": "Other Cafe", "count": 3},
                ],
            },
        )
        second = await self.ask("Meal", state=first["state"])
        self.assertEqual(second["message"], "Where would you like to eat?")
        self.assertEqual(
            [c["value"] for c in second["choices"]], ["Cafe", "Other Cafe", "any"]
        )
        self.store.search.return_value = results(
            [meal(item_name="French Toast", category="meal")]
        )
        final = await self.ask("Cafe", state=second["state"])
        self.assertEqual(final["status"], "recommended")
        self.assertEqual(final["state"]["intent"]["food_style"], "sweet")
        query = self.store.search.call_args.args[0]
        self.assertEqual(query["targets"], {"protein_g": 30})
        self.assertEqual(query["location"], "Cafe")
        self.interpret.assert_not_awaited()

    async def test_us56_sweet_request_survives_category_and_location_choices(self):
        sweet = meal(
            "sweet",
            item_name="French Toast",
            location="Damor Chai Cafe",
            category="meal",
        )
        salad = meal(
            "salad",
            item_name="Harissa Chicken Salad",
            location="Damor Chai Cafe",
            category="meal",
            sugars_g=30,
        )
        self.store.context.return_value["locations"] = [{"name": "Damor Chai Cafe"}]
        self.store.search.return_value = results([salad, sweet])
        first = await self.ask("find me something sweet")
        self.assertEqual(first["state"]["intent"]["food_style"], "sweet")
        self.assertEqual(first["meal"]["name"], "French Toast")
        self.assertEqual(
            self.store.search.call_args.args[0]["kinds"], ["meal", "beverage", "snack"]
        )
        for text in ("Meal", "Damor Chai Cafe"):
            state = first["state"]
            state["excluded_ids"] = []
            if text == "Damor Chai Cafe":
                state["awaiting"] = "location"
            reply = await self.ask(text, state=state)
            self.assertEqual(reply["state"]["intent"]["food_style"], "sweet")
            self.assertEqual(reply["meal"]["name"], "French Toast")
        self.interpret.assert_not_awaited()

    async def test_us56_sweet_search_does_not_return_a_savory_meal_or_discard_allergies(
        self,
    ):
        self.store.search.return_value = results(
            [meal(item_name="Harissa Chicken Salad", sugars_g=50)]
        )
        reply = await self.ask("something sweet with at least 20 grams of protein")
        self.assertEqual(reply["status"], "needs_clarification")
        self.assertIn("sweet", reply["message"])
        query = self.store.search.call_args.args[0]
        self.assertEqual(query["ranges"]["protein_g"]["min"], 20)
        self.assertEqual(query["food_style"], "sweet")
        self.store.context.return_value["dietary"] = {"allergies": ["peanut"]}
        self.store.search.return_value = results(
            [meal(item_name="Chocolate Cookie", kind="snack")]
        )
        reply = await self.ask("something sweet")
        self.assertNotEqual(reply["status"], "recommended")
        self.assertEqual(self.store.search.call_args.args[0]["allergies"], ["peanut"])

    async def test_us56_relative_followups_keep_sweet_preference_and_recover_old_relative_locations(
        self,
    ):
        state = {
            "intent": {"food_style": "sweet", "location": "Damor Chai Cafe"},
            "last_location": "Damor Chai Cafe",
        }
        self.store.search.return_value = results(
            [
                meal(
                    "cookie",
                    item_name="Chocolate Cookie",
                    location="The Den",
                    kind="snack",
                )
            ]
        )
        for text in (
            "Recommend something from somewhere else",
            "find me something at another restaurant",
            "suggest a meal elsewhere",
        ):
            with self.subTest(text=text):
                reply = await self.ask(text, state=state)
                query = self.store.search.call_args.args[0]
                self.assertNotIn("location", query)
                self.assertEqual(query["excluded_locations"], ["Damor Chai Cafe"])
                self.assertEqual(query["food_style"], "sweet")
                self.assertEqual(reply["meal"]["location"], "The Den")
        state["intent"]["location"] = "somewhere else"
        reply = await self.ask("Find me another meal", state=state)
        self.assertNotIn("location", self.store.search.call_args.args[0])
        self.assertEqual(reply["meal"]["location"], "The Den")
        self.interpret.assert_not_awaited()

    async def test_us56_explicitly_changing_sweet_preference_is_allowed_without_changing_diet(
        self,
    ):
        reply = await self.ask(
            "not sweet anymore",
            state={"intent": {"food_style": "sweet", "restrictions": ["vegetarian"]}},
        )
        query = self.store.search.call_args.args[0]
        self.assertNotIn("food_style", query)
        self.assertEqual(query["restrictions"], ["vegetarian"])
        self.assertEqual(reply["status"], "recommended")

    async def test_us56_sweet_meal_no_match_offers_explicitly_broadening_food_type(
        self,
    ):
        self.store.search.return_value = results([])
        reply = await self.ask(
            "Meal",
            state={
                "intent": {"food_style": "sweet", "ranges": {"protein_g": {"min": 20}}}
            },
        )
        self.assertEqual(
            reply["choices"][0]["value"], "Include sweet snacks and drinks"
        )
        self.store.search.return_value = results(
            [
                meal(
                    "smoothie",
                    item_name="Protein Smoothie",
                    kind="beverage",
                    category="drink",
                )
            ]
        )
        reply = await self.ask(reply["choices"][0]["value"], state=reply["state"])
        query = self.store.search.call_args.args[0]
        self.assertEqual(query["food_style"], "sweet")
        self.assertEqual(query["ranges"], {"protein_g": {"min": 20}})
        self.assertNotIn("category", query)
        self.assertEqual(reply["meal"]["name"], "Protein Smoothie")

    async def test_us56_different_place_excludes_last_restaurant_and_keeps_limits(self):
        for text in (
            "show me something at a different place",
            "another restaurant",
            "somewhere else",
            "a different dining spot",
        ):
            with self.subTest(text=text):
                self.store.search.return_value = results([meal(location="The Den")])
                reply = await self.ask(
                    text,
                    state={
                        "intent": {
                            "location": "The Halal Shack",
                            "ranges": {"protein_g": {"min": 20}},
                        },
                        "last_location": "The Halal Shack",
                    },
                )
                query = self.store.search.call_args.args[0]
                self.assertNotIn("location", query)
                self.assertEqual(query["excluded_locations"], ["The Halal Shack"])
                self.assertEqual(query["ranges"], {"protein_g": {"min": 20}})
                self.assertEqual(reply["meal"]["location"], "The Den")
                self.interpret.assert_not_awaited()

    async def test_us56_restaurant_question_lists_catalogue_instead_of_choosing_food(
        self,
    ):
        self.store.context.return_value["locations"] = [
            {"name": "The Den"},
            {"name": "The Halal Shack"},
            {"name": "Blenz Bowls"},
        ]
        for text in (
            "What restaurants are available?",
            "Where can I eat?",
            "Show me the dining locations",
        ):
            with self.subTest(text=text):
                reply = await self.ask(
                    text, state={"intent": {"ranges": {"protein_g": {"min": 20}}}}
                )
                self.assertEqual(reply["status"], "needs_clarification")
                self.assertEqual(
                    {choice["value"] for choice in reply["choices"]},
                    {"The Den", "The Halal Shack", "Blenz Bowls", "any"},
                )
                self.assertNotIn("meal", reply)
                self.assertEqual(
                    reply["state"]["intent"]["ranges"], {"protein_g": {"min": 20}}
                )
        self.interpret.assert_not_awaited()
        self.store.search.assert_not_awaited()

    async def test_us56_balanced_alternatives_offer_another_restaurant_when_available(
        self,
    ):
        self.store.search.return_value = results(
            [
                meal("halal", location="The Halal Shack"),
                meal("den", location="The Den"),
            ]
        )
        reply = await self.ask(
            "What other options are there?", state={"last_location": "The Halal Shack"}
        )
        self.assertEqual(reply["meal"]["location"], "The Den")
        # A named restaurant and an explicit nutrition objective take precedence.
        for intent in ({"location": "The Halal Shack"}, {"sort": "protein_desc"}):
            reply = await self.ask(
                "What other options are there?",
                state={"intent": intent, "last_location": "The Halal Shack"},
            )
            self.assertEqual(reply["meal"]["location"], "The Halal Shack")

    async def test_us56_restaurant_browsing_handles_missing_data_and_preserves_state(
        self,
    ):
        previous = {"intent": {"location": "Cafe", "allergies": ["peanut"]}}
        reply = await self.ask("What restaurants are available?", state=previous)
        self.assertIn("no dining locations", reply["message"])
        self.store.context.side_effect = self.api.MenuUnavailable()
        reply = await self.ask("What restaurants are available?", state=previous)
        self.assertIn("try again", reply["message"])
        self.assertEqual(reply["state"]["intent"]["allergies"], ["peanut"])
        self.assertEqual(reply["state"]["intent"]["location"], "Cafe")
        self.interpret.assert_not_awaited()

    async def test_us56_no_location_preference_clears_only_the_old_location(self):
        self.store.search.return_value = results([meal(location="The Den")])
        reply = await self.ask(
            "No preference",
            state={
                "intent": {"location": "Cafe", "ranges": {"protein_g": {"min": 20}}},
                "awaiting": "location",
                "asked": ["location"],
            },
        )
        query = self.store.search.call_args.args[0]
        self.assertNotIn("location", query)
        self.assertEqual(query["ranges"], {"protein_g": {"min": 20}})
        self.assertEqual(reply["meal"]["location"], "The Den")

    async def asyncSetUp(self):
        self.api = importlib.import_module("app.meal_discovery")
        self.store = AsyncMock()
        self.store.context.return_value = {
            "dietary": {},
            "remaining": {},
            "preferred_locations": [],
        }
        self.store.search.return_value = results([meal()])
        self.interpret = AsyncMock()

    async def ask(self, text, **kwargs):
        return await self.api.discover(
            text=text, store=self.store, interpreter=self.interpret, **kwargs
        )

    async def test_us56_broad_vegetarian_search_is_cross_location_and_needs_no_model(
        self,
    ):
        reply = await self.ask("Find a vegetarian meal on Grounds.")
        query = self.store.search.call_args.args[0]
        self.assertEqual(query["restrictions"], ["vegetarian"])
        self.assertNotIn("location", query)
        self.assertEqual(reply["status"], "recommended")
        self.assertEqual(reply["meal"]["nutrition"]["protein_g"], 30)
        self.interpret.assert_not_awaited()

    async def test_us56_distinct_candidates_drive_real_choices_and_preserve_constraints(
        self,
    ):
        self.store.search.return_value = results(
            [meal()],
            12,
            {
                "category": [
                    {"value": "bowl", "count": 6},
                    {"value": "sandwich", "count": 6},
                ],
                "location": [],
            },
        )
        first = await self.ask("Find a vegetarian meal on Grounds.")
        self.assertEqual(first["status"], "needs_clarification")
        self.assertEqual(
            [c["value"] for c in first["choices"]], ["bowl", "sandwich", "any"]
        )
        self.store.search.return_value = results([meal()], 3)
        second = await self.ask("Bowl.", state=first["state"])
        q = self.store.search.call_args.args[0]
        self.assertEqual(q["category"], "bowl")
        self.assertEqual(q["restrictions"], ["vegetarian"])
        self.assertEqual(second["status"], "recommended")
        self.interpret.assert_not_awaited()

    async def test_us56_numeric_boundaries_macros_and_no_silent_relaxation(self):
        await self.ask(
            "Find a meal under 600 calories with at least 35 grams of protein."
        )
        q = self.store.search.call_args.args[0]
        self.assertEqual(
            q["ranges"]["calories_kcal"], {"max": 600, "max_exclusive": True}
        )
        self.assertEqual(q["ranges"]["protein_g"], {"min": 35, "min_exclusive": False})
        self.interpret.assert_not_awaited()
        self.store.search.return_value = results([])
        reply = await self.ask(
            "Find a meal under 600 calories with at least 35 grams of protein."
        )
        self.assertEqual(reply["status"], "needs_clarification")
        self.assertIn("adjust", reply["message"].lower())
        self.assertEqual(reply["state"]["intent"]["ranges"]["protein_g"]["min"], 35)

    async def test_us56_saved_dietary_is_hard_but_daily_remaining_is_soft(self):
        self.store.context.return_value = {
            "dietary": {"allergies": ["peanuts"], "restrictions": ["vegetarian"]},
            "remaining": {
                "calories_kcal": 300,
                "protein_g": 20,
                "carbs_g": 40,
                "fat_g": 8,
            },
            "preferred_locations": ["Other Cafe"],
        }
        reply = await self.ask("Find a meal on Grounds.")
        q = self.store.search.call_args.args[0]
        self.assertEqual(q["allergies"], ["peanut"])
        self.assertEqual(q["restrictions"], ["vegetarian"])
        self.assertNotIn("ranges", q)
        self.assertEqual(q["remaining"]["calories_kcal"], 300)
        # The stub violates the allergy evidence boundary; do not trust retrieved rows.
        self.assertNotEqual(reply["status"], "recommended")
        self.store.context.return_value["dietary"] = {}
        reply = await self.ask("Find a meal on Grounds.")
        self.assertEqual(reply["status"], "recommended")
        self.assertIn("calories", reply["nutrition_notes"][0].lower())
        self.assertIn("150", reply["nutrition_notes"][0])

    async def test_us56_greeting_never_recommends_or_calls_model(self):
        for text in ["Hi", "hello!", "Hey there 👋", "good morning"]:
            reply = await self.ask(text)
            self.assertEqual(reply["status"], "needs_clarification")
        self.store.search.assert_not_awaited()
        self.interpret.assert_not_awaited()

    async def test_us56_malformed_interpretation_and_database_errors_are_safe(self):
        self.interpret.return_value = {
            "sort": "DROP TABLE",
            "ranges": {"password": {"min": 1}},
        }
        reply = await self.ask("Could I have a crunchy savory option?")
        self.assertEqual(reply["status"], "recommendation_failed")
        self.assertEqual(reply["reason"], "interpretation_failed")
        self.assertEqual(self.interpret.await_count, 2)
        self.assertNotIn("DROP", str(reply))
        self.store.search.side_effect = RuntimeError("private connection password")
        reply = await self.ask("Find a meal on Grounds.")
        self.assertEqual(reply["status"], "recommendation_failed")
        self.assertNotIn("password", str(reply))

    async def test_us56_relative_followups_replace_only_the_requested_dimension(self):
        first = await self.ask("Find a vegetarian meal on Grounds.")
        await self.ask("Something with more protein.", state=first["state"])
        q = self.store.search.call_args.args[0]
        self.assertEqual(q["sort"], "protein_desc")
        self.assertEqual(q["restrictions"], ["vegetarian"])
        await self.ask("From a different location.", state=first["state"])
        self.assertEqual(
            self.store.search.call_args.args[0]["excluded_locations"], ["Cafe"]
        )
        await self.ask("Actually, I want a sandwich.", state=first["state"])
        self.assertEqual(self.store.search.call_args.args[0]["category"], "sandwich")

    async def test_us56_unknown_metadata_does_not_become_a_dietary_match(self):
        self.store.search.return_value = results(
            [meal(dietary={}, metadata_source=None)]
        )
        reply = await self.ask("Find me a vegan meal.")
        self.assertEqual(reply["status"], "needs_clarification")
        self.assertNotIn("meal", reply)

    async def test_us56_complete_meals_never_return_a_topping_or_double_count_combo(
        self,
    ):
        self.store.search.return_value = results(
            [meal(kind="component", calories_kcal=15)]
        )
        reply = await self.ask("Find a meal on Grounds.")
        self.assertNotEqual(reply["status"], "recommended")
        self.store.search.return_value = results(
            [meal(item_name="Pork dumpling combo", calories_kcal=655)]
        )
        reply = await self.ask("Find a meal on Grounds.")
        self.assertEqual(reply["meal"]["nutrition"]["calories_kcal"], 655)

    async def test_us56_no_preference_ends_refinement_and_explicit_multiple_are_honored(
        self,
    ):
        self.store.search.return_value = results(
            [meal(), meal("b"), meal("c")],
            10,
            {
                "category": [
                    {"value": "bowl", "count": 5},
                    {"value": "sandwich", "count": 5},
                ],
                "location": [],
            },
        )
        reply = await self.ask("Find a meal on Grounds.")
        reply = await self.ask("No preference", state=reply["state"])
        self.assertEqual(reply["status"], "recommended")
        reply = await self.ask("Show me three meal options on Grounds.")
        self.assertEqual(len(reply["alternatives"]), 2)

    async def test_us56_location_aliases_and_typos_resolve_without_dropping_restrictions(
        self,
    ):
        self.store.context.return_value = {
            "dietary": {},
            "remaining": {},
            "locations": [
                {"name": "The Halal Shack", "aliases": ["halal shack"]},
                {"name": "Saxbys at Shannon Library", "aliases": ["saxbys"]},
            ],
        }
        self.store.search.return_value = results([meal(location="The Halal Shack")])
        await self.ask("Find the highest-protein meal at The Halal Shak.")
        self.assertEqual(
            self.store.search.call_args.args[0]["location"], "The Halal Shack"
        )
        self.interpret.assert_not_awaited()
        self.store.search.return_value = results(
            [meal(location="Saxbys at Shannon Library")]
        )
        await self.ask("Find a vegetarian meal at Saxbys.")
        self.assertEqual(
            self.store.search.call_args.args[0]["location"], "Saxbys at Shannon Library"
        )
        self.assertEqual(
            self.store.search.call_args.args[0]["restrictions"], ["vegetarian"]
        )

    async def test_us56_provider_schema_uses_compact_allowlisted_nutrient_bounds(
        self,
    ):
        schema = self.api.intent_schema()
        ranges = schema["properties"]["ranges"]
        self.assertEqual(ranges["type"], "array")
        self.assertEqual(
            set(ranges["items"]["properties"]["nutrient"]["enum"]),
            set(self.api.NUTRIENTS),
        )
        self.assertIs(ranges["items"]["additionalProperties"], False)

    async def test_us56_bounded_search_does_not_claim_no_match_or_global_optimality(
        self,
    ):
        self.store.search.return_value = {**results([]), "search_complete": False}
        reply = await self.ask("Find a meal on Grounds.")
        self.assertIn("narrow", reply["message"].lower())
        self.assertNotIn("couldn’t find", reply["message"].lower())
        self.store.search.return_value = {**results([meal()]), "search_complete": False}
        reply = await self.ask("Find the highest-protein meal.")
        self.assertNotIn("highest-protein matching", reply["explanation"])
        self.assertFalse(reply["search_complete"])
        self.assertTrue(
            any(
                "higher-protein option may be available" in note
                for note in reply["nutrition_notes"]
            )
        )

    async def test_us56_saved_needs_are_applied_fresh_instead_of_baked_into_chat_state(
        self,
    ):
        self.store.context.return_value = {
            "dietary": {"restrictions": ["vegetarian"]},
            "remaining": {},
        }
        first = await self.ask("Find a meal on Grounds.")
        self.assertEqual(first["state"]["intent"]["restrictions"], [])
        self.store.context.return_value = {"dietary": {}, "remaining": {}}
        await self.ask("Something lighter.", state=first["state"])
        self.assertNotIn("restrictions", self.store.search.call_args.args[0])

    async def test_us56_budget_and_service_time_are_not_silently_dropped(self):
        reply = await self.ask("Find a meal under $10 on Grounds.")
        self.assertEqual(reply["status"], "needs_clarification")
        self.assertIn("price", reply["message"].lower())
        self.store.search.assert_not_awaited()
        reply = await self.ask("Find a meal open at 12:00.")
        self.assertIn("hours", reply["message"].lower())
        self.store.search.assert_not_awaited()

    async def test_us56_negated_diets_and_conflicting_numeric_ranges_are_not_guessed(
        self,
    ):
        self.interpret.return_value = {"text": "chicken", "restrictions": []}
        await self.ask("I am not vegetarian; I want chicken.")
        self.interpret.assert_awaited_once()
        self.assertNotIn("restrictions", self.store.search.call_args.args[0])
        self.interpret.reset_mock()
        reply = await self.ask("Find a meal over 900 calories and under 600 calories.")
        self.assertEqual(reply["status"], "needs_clarification")
        self.assertNotEqual(
            reply.get("state", {})
            .get("intent", {})
            .get("ranges", {})
            .get("calories_kcal", {})
            .get("min"),
            900,
        )

    async def test_us56_interpreted_prices_and_hours_require_explicit_relaxation(self):
        for fields, keyword in [
            ({"budget_cents": 1000}, "price"),
            ({"meal_time": "12:00"}, "hours"),
        ]:
            self.interpret.return_value = fields
            reply = await self.ask("A lunch costing ten dollars, please")
            self.assertEqual(reply["status"], "needs_clarification")
            self.assertIn(keyword, reply["message"].lower())
        self.store.search.assert_not_awaited()

    async def test_us56_punctuation_does_not_trigger_an_arbitrary_meal(self):
        reply = await self.ask("???")
        self.assertEqual(reply["status"], "needs_clarification")
        self.store.search.assert_not_awaited()
        self.interpret.assert_not_awaited()

    async def test_us56_ambiguous_shared_brand_alias_is_not_arbitrarily_resolved(self):
        self.store.context.return_value["locations"] = [
            {"name": "Cafe at A", "aliases": ["Cafe"]},
            {"name": "Cafe at B", "aliases": ["Cafe"]},
        ]
        reply = await self.ask("Find a meal at Cafe.")
        self.assertEqual(reply["status"], "needs_clarification")
        self.assertEqual(
            {c["value"] for c in reply["choices"]}, {"Cafe at A", "Cafe at B"}
        )
        self.store.search.assert_not_awaited()

    async def test_us56_explicit_budget_relaxation_resumes_search(self):
        first = await self.ask("Find a meal under $10.")
        second = await self.ask("Search without a cash budget", state=first["state"])
        self.assertEqual(second["status"], "recommended")
        query = self.store.search.call_args.args[0]
        self.assertNotIn("excluded_ingredients", query)
        self.interpret.assert_not_awaited()

    async def test_us56_natural_language_interpretation_uses_compact_schema_not_menu(
        self,
    ):
        from unittest.mock import patch

        with patch.object(
            self.api,
            "request_structured_groq",
            AsyncMock(
                return_value='{"text":"chicken","ranges":[{"nutrient":"protein_g","min":25,"max":null,"min_exclusive":false,"max_exclusive":false}],"updated_fields":["text","ranges"]}'
            ),
        ) as provider:
            parsed = await self.api.interpret_discovery(
                "chicken with twenty five grams", {}
            )
        self.assertEqual(parsed["ranges"]["protein_g"]["min"], 25)
        self.assertNotIn("max", parsed["ranges"]["protein_g"])
        self.assertNotIn("fat_g", parsed["ranges"])
        messages = provider.call_args.args[0]
        self.assertEqual(len(messages), 2)
        self.assertNotIn("menu", __import__("json").loads(messages[1]["content"]))

    async def test_us56_invalid_state_and_numeric_schema_fail_safely(self):
        reply = await self.ask("Find a meal", state={"unexpected": "private"})
        self.assertIn("start a new", reply["message"])
        for ranges in [
            {"protein_g": {"min_exclusive": 1}},
            {"protein_g": {"min": -1}},
            {"protein_g": {}},
        ]:
            with self.assertRaises(ValueError):
                self.api.SearchIntent.model_validate({"ranges": ranges})

    async def test_us56_supported_followups_preserve_context(self):
        first = await self.ask("Find a high-protein meal without meat.")
        self.assertEqual(
            self.store.search.call_args.args[0]["restrictions"], ["vegetarian"]
        )
        await self.ask("What other options are there?", state=first["state"])
        self.assertIn("meal-a", self.store.search.call_args.args[0]["exclude_ids"])
        await self.ask("Without cheese.", state=first["state"])
        self.assertEqual(
            self.store.search.call_args.args[0]["excluded_ingredients"], ["cheese"]
        )
        await self.ask("Something lighter.", state=first["state"])
        self.assertIn(
            "lowest-calorie", (await self.ask("Something lighter."))["explanation"]
        )
        self.assertEqual(
            self.api.fast_intent(
                "Cafe", self.api.SearchState(awaiting="location")
            ).location,
            "Cafe",
        )
        self.assertIsNone(
            self.api.fast_intent(
                "find a meal from any location", self.api.SearchState()
            ).location
        )
        self.assertIsNone(
            self.api.fast_intent(
                "search without an opening-time requirement", self.api.SearchState()
            ).meal_time
        )
        pending = await self.ask("Find a meal open at noon")
        self.assertEqual(
            (await self.ask("Any time", state=pending["state"]))["status"],
            "recommended",
        )

    async def test_us56_model_omissions_cannot_drop_unchanged_request_constraints(self):
        from unittest.mock import patch

        with patch.object(
            self.api,
            "request_structured_groq",
            AsyncMock(
                return_value='{"text":"chicken salad","restrictions":[],"ranges":[],"updated_fields":["text"]}'
            ),
        ):
            parsed = await self.api.interpret_discovery(
                "Try a chicken salad",
                {
                    "ranges": {"calories_kcal": {"max": 600}},
                    "restrictions": ["gluten-free"],
                },
            )
        self.assertEqual(parsed["restrictions"], ["gluten-free"])
        self.assertEqual(parsed["ranges"], {"calories_kcal": {"max": 600}})
        self.assertEqual(parsed["text"], "chicken salad")

    async def test_us56_unused_schema_nutrients_do_not_become_unknown_nutrition_requirements(
        self,
    ):
        from unittest.mock import patch

        with patch.object(
            self.api,
            "request_structured_groq",
            AsyncMock(
                return_value='{"ranges":[{"nutrient":"protein_g","min":30,"max":null,"min_exclusive":false,"max_exclusive":false},{"nutrient":"sodium_mg","min":null,"max":null,"min_exclusive":false,"max_exclusive":false}],"updated_fields":["ranges"]}'
            ),
        ):
            parsed = await self.api.interpret_discovery("Thirty grams of protein", {})
        self.assertEqual(list(parsed["ranges"]), ["protein_g"])

    async def test_us56_unknown_model_patch_fields_are_rejected(self):
        from unittest.mock import patch

        with (
            patch.object(
                self.api,
                "request_structured_groq",
                AsyncMock(return_value='{"updated_fields":["sql"]}'),
            ),
            self.assertRaises(self.api.InvalidInterpretation),
        ):
            await self.api.interpret_discovery("Drop table", {})

    async def test_us56_price_clarification_preserves_other_initial_requirements(self):
        first = await self.ask("Find a vegan meal under $10 on Grounds.")
        self.assertEqual(first["choices"][0]["value"], "Search without a cash budget")
        self.assertEqual(first["state"]["intent"]["restrictions"], ["vegan"])
        self.store.search.return_value = results([meal(dietary={"vegan": True})])
        second = await self.ask("Search without a cash budget", state=first["state"])
        self.assertEqual(self.store.search.call_args.args[0]["restrictions"], ["vegan"])
        self.assertEqual(second["status"], "recommended")

    async def test_us56_ingredient_followup_is_not_mistaken_for_a_location_answer(self):
        await self.ask(
            "Without cheese", state={"awaiting": "location", "asked": ["location"]}
        )
        query = self.store.search.call_args.args[0]
        self.assertEqual(query["excluded_ingredients"], ["cheese"])
        self.assertNotIn("location", query)

    async def test_us56_oversized_cash_amount_does_not_overflow_the_request(self):
        reply = await self.ask("Find a vegan meal under $" + "9" * 400)
        self.assertEqual(reply["status"], "needs_clarification")
        self.store.search.assert_not_awaited()

    async def test_us56_malformed_compact_bounds_are_rejected_before_sql(self):
        from unittest.mock import patch

        for raw in [
            "[]",
            '{"ranges":{}}',
            '{"ranges":[{"nutrient":"secret","min":1}]}',
            '{"ranges":[{"nutrient":"protein_g","min":1},{"nutrient":"protein_g","min":2}]}',
        ]:
            with (
                patch.object(
                    self.api, "request_structured_groq", AsyncMock(return_value=raw)
                ),
                self.assertRaises(self.api.InvalidInterpretation),
            ):
                await self.api.interpret_discovery("A meal", {})

    async def test_us56_approximate_protein_is_a_soft_target_across_grounds(self):
        self.store.search.return_value = results([meal(protein_g=39)])
        reply = await self.ask(
            "I am looking for something with around 40 grams of protein on grounds"
        )
        self.assertEqual(reply["status"], "recommended")
        query = self.store.search.call_args.args[0]
        self.assertEqual(query["targets"], {"protein_g": 40})
        self.assertEqual(
            self.api.fast_intent(
                "around 400 mg of protein", self.api.SearchState()
            ).targets,
            {"protein_g": 0.4},
        )
        self.assertEqual(query["sort"], "target_distance")
        self.assertNotIn("ranges", query)
        self.assertNotIn("location", query)
        self.assertEqual(reply["unsupported_details"], [])
        self.interpret.assert_not_awaited()

    async def test_us56_approximate_targets_keep_explicit_limits_and_saved_diets(self):
        self.store.context.return_value["dietary"] = {"restrictions": ["vegetarian"]}
        await self.ask(
            "Find a meal with about 40 grams of protein and under 600 calories on Grounds."
        )
        q = self.store.search.call_args.args[0]
        self.assertEqual(q["targets"], {"protein_g": 40})
        self.assertEqual(q["ranges"]["calories_kcal"]["max"], 600)
        self.assertEqual(q["restrictions"], ["vegetarian"])
        self.assertNotIn("protein_g", q["ranges"])

    async def test_us56_model_targets_are_typed_preferences_not_numeric_limits(self):
        from unittest.mock import patch

        raw = '{"targets":[{"nutrient":"protein_g","value":40}],"sort":"target_distance","updated_fields":["targets","sort"]}'
        with patch.object(
            self.api, "request_structured_groq", AsyncMock(return_value=raw)
        ):
            parsed = await self.api.interpret_discovery(
                "roughly forty grams of protein", {}
            )
        self.assertEqual(parsed["targets"], {"protein_g": 40})
        self.assertNotIn("ranges", parsed)
        for raw in [
            '{"targets":{}}',
            '{"targets":[{"nutrient":"secret","value":1}]}',
            '{"targets":[{"nutrient":"protein_g","value":30},{"nutrient":"protein_g","value":40}]}',
        ]:
            with (
                patch.object(
                    self.api, "request_structured_groq", AsyncMock(return_value=raw)
                ),
                self.assertRaises(self.api.InvalidInterpretation),
            ):
                await self.api.interpret_discovery("roughly forty", {})
        with self.assertRaises(ValueError):
            self.api.SearchIntent(targets={"secret": 40})

    async def test_us56_incomplete_background_build_search_does_not_warn_about_a_valid_sandwich(
        self,
    ):
        self.store.search.return_value = {
            **results([meal(item_name="Ham, Egg & Cheese Melt", category="sandwich")]),
            "search_complete": False,
        }
        reply = await self.ask("Find a meal with at least 30 grams of protein.")
        self.assertEqual(reply["status"], "recommended")
        self.assertEqual(reply["nutrition_notes"], [])
        self.assertFalse(reply["search_complete"])
