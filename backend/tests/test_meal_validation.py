"""Independent boundary checks for #44 menu retrieval and composition."""

import unittest

from test_meal_discovery import meal

from app.meal_validation import valid_candidate


class CandidateValidationTests(unittest.TestCase):
    def test_us56_sweet_matching_uses_food_names_and_complete_servings_not_sugar_amount(
        self,
    ):
        query = {"food_style": "sweet", "kinds": ["meal", "snack", "beverage"]}
        for name in (
            "Chocolate Cookie",
            "French Toast",
            "Fruit Parfait",
            "Beach Bum Smoothie",
            "Milkshake",
            "Cinnamon Raisin Bagel",
        ):
            with self.subTest(name=name):
                self.assertTrue(valid_candidate(meal(item_name=name), query))
        for name in (
            "Harissa Chicken Salad",
            "Sweet Potato Fries",
            "Waffle Potato Chips",
            "Loaded Fries",
            "BBQ Beef Bowl",
        ):
            with self.subTest(name=name):
                self.assertFalse(
                    valid_candidate(meal(item_name=name, sugars_g=50), query)
                )
        self.assertFalse(
            valid_candidate(meal(item_name="Cookie", total_basis="component"), query)
        )
        self.assertFalse(
            valid_candidate(meal(item_name="Cookie", kind="component"), query)
        )

    def test_us56_malformed_record_types_are_rejected_without_crashing(self):
        for row, query in [
            (meal(location=42), {"location": "Cafe"}),
            (meal(dietary=None), {"restrictions": ["vegan"]}),
            (meal(ingredients=[{}]), {"excluded_ingredients": ["cheese"]}),
            (meal(allergens=[{}], allergen_complete=True), {"allergies": ["peanut"]}),
            (meal(id=""), {}),
            (meal(protein_g=float("nan")), {"ranges": {"protein_g": {"min": 20}}}),
            (meal(protein_g=True), {"ranges": {"protein_g": {"min": 0}}}),
        ]:
            with self.subTest(row=row):
                self.assertFalse(valid_candidate(row, query))

    def test_us56_all_hard_constraints_are_checked_independently(self):
        for query in [
            {"location": "Elsewhere"},
            {"exclude_ids": ["meal-a"]},
            {"excluded_locations": ["Cafe"]},
            {"category": "sandwich"},
            {"meal_exchange_only": True},
            {"ranges": {"protein_g": {"min": 30, "min_exclusive": True}}},
            {"ranges": {"calories_kcal": {"max": 450, "max_exclusive": True}}},
        ]:
            self.assertFalse(valid_candidate(meal(), query))
        self.assertTrue(
            valid_candidate(
                meal(ingredients=["rice", "chickpeas"]),
                {
                    "required_ingredients": ["chickpeas"],
                    "excluded_ingredients": ["cheese"],
                },
            )
        )

    def test_us56_ingredient_requirements_and_exclusions_fail_closed(self):
        self.assertFalse(
            valid_candidate(
                meal(ingredients=["rice", "cheese"]),
                {"excluded_ingredients": ["cheese"]},
            )
        )
        self.assertFalse(
            valid_candidate(
                meal(ingredients=["rice"]), {"required_ingredients": ["chicken"]}
            )
        )
