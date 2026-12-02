import importlib
import unittest

from test_meal_discovery import meal


class CompositionTests(unittest.TestCase):
    def setUp(self):
        self.api = importlib.import_module("app.meal_composition")
        self.base = meal(
            "base", kind="base", total_basis="base", calories_kcal=300, protein_g=5
        )
        self.side = meal(
            "rice",
            kind="component",
            total_basis="additive",
            calories_kcal=220,
            protein_g=4,
        )
        self.sauce = meal(
            "sauce",
            kind="component",
            total_basis="additive",
            calories_kcal=15,
            protein_g=0,
        )
        self.protein = meal(
            "pork",
            kind="component",
            total_basis="component",
            calories_kcal=420,
            protein_g=25,
        )

    def test_us56_adds_known_components_once_and_preserves_fractional_nutrients(self):
        base = {**self.base, "calories_kcal": 0, "protein_g": 0}
        groups = [
            {"id": "protein", "minimum": 1, "maximum": 1, "options": [self.protein]},
            {"id": "side", "minimum": 1, "maximum": 1, "options": [self.side]},
            {"id": "sauce", "minimum": 1, "maximum": 1, "options": [self.sauce]},
        ]
        result = self.api.construct(base, groups, {}, max_nodes=100)
        self.assertTrue(result.complete)
        self.assertEqual(len(result.candidates), 1)
        self.assertEqual(result.candidates[0]["calories_kcal"], 655)
        self.assertEqual(result.candidates[0]["protein_g"], 29)

    def test_us56_does_not_add_sides_to_predefined_totals(self):
        fixed = meal(calories_kcal=655)
        with self.assertRaises(ValueError):
            self.api.construct(
                fixed,
                [{"id": "side", "minimum": 1, "maximum": 1, "options": [self.side]}],
                {},
            )

    def test_us56_prunes_limits_and_distinguishes_exhaustion_from_no_match(self):
        options = [
            meal(
                str(i),
                kind="component",
                total_basis="additive",
                calories_kcal=100,
                protein_g=1,
            )
            for i in range(20)
        ]
        groups = [{"id": "toppings", "minimum": 5, "maximum": 5, "options": options}]
        truncated = self.api.construct(self.base, groups, {}, max_nodes=10)
        self.assertFalse(truncated.complete)
        self.assertLessEqual(truncated.visited, 10)
        none = self.api.construct(
            self.base, groups, {"ranges": {"calories_kcal": {"max": 200}}}, max_nodes=10
        )
        self.assertTrue(none.complete)
        self.assertEqual(none.candidates, [])

    def test_us56_keeps_unknown_values_unknown_and_enforces_location_and_group_rules(
        self,
    ):
        base = {**self.base, "protein_g": None}
        result = self.api.construct(
            base,
            [{"id": "one", "minimum": 1, "maximum": 1, "options": [self.side]}],
            {},
        )
        self.assertIsNone(result.candidates[0]["protein_g"])
        with self.assertRaises(ValueError):
            self.api.construct(
                self.base,
                [
                    {
                        "id": "wrong",
                        "minimum": 1,
                        "maximum": 1,
                        "options": [meal(location="Other")],
                    }
                ],
                {},
            )

    def test_us56_required_ingredient_can_come_from_one_component(self):
        from test_meal_discovery import meal

        base = meal("base", kind="base", total_basis="base", ingredients=["acai"])
        topping = meal(
            "banana", item_name="banana", kind="component", ingredients=["banana"]
        )
        result = self.api.construct(
            base,
            [{"id": "fruit", "minimum": 1, "maximum": 1, "options": [topping]}],
            {"required_ingredients": ["banana"]},
        )
        self.assertEqual(len(result.candidates), 1)
        self.assertIn("banana", result.candidates[0]["ingredients"])
        self.assertIn("banana", result.candidates[0]["serving_description"])

    def test_us56_retains_only_best_configuration_without_losing_match_count(self):
        options = [{**self.side, "id": str(i), "protein_g": i} for i in range(8)]
        result = self.api.construct(
            self.base,
            [{"id": "pick", "minimum": 1, "maximum": 1, "options": options}],
            {},
            best_key=lambda row: -row["protein_g"],
        )
        self.assertEqual(result.match_count, 8)
        self.assertEqual(len(result.candidates), 1)
        self.assertEqual(result.candidates[0]["protein_g"], 12)
        self.assertTrue(result.complete)

    def test_us56_invalid_rules_missing_evidence_and_unknown_nutrition(self):
        for maximum in [0, 100001]:
            with self.assertRaises(ValueError):
                self.api.construct(self.base, [], {}, max_nodes=maximum)
        with self.assertRaises(ValueError):
            self.api.construct(
                self.base, [{"minimum": 2, "maximum": 1, "options": []}], {}
            )
        with self.assertRaises(ValueError):
            self.api.construct(
                self.base,
                [
                    {
                        "minimum": 1,
                        "maximum": 1,
                        "options": [{**self.side, "location": "Other"}],
                    }
                ],
                {},
            )
        self.assertEqual(
            self.api.construct(self.base, [], {"restrictions": ["vegan"]}).candidates,
            [],
        )
        self.assertEqual(
            self.api.construct(
                self.base, [{"minimum": 1, "maximum": 1, "options": []}], {}
            ).candidates,
            [],
        )
        unknown = {**self.side, "protein_g": None}
        groups = [{"minimum": 1, "maximum": 1, "options": [unknown]}]
        self.assertEqual(
            self.api.construct(
                self.base, groups, {"ranges": {"protein_g": {"min": 1}}}
            ).candidates,
            [],
        )
        self.assertIsNone(
            self.api.construct(self.base, groups, {}).candidates[0]["protein_g"]
        )
        self.assertEqual(
            self.api.construct(
                self.base,
                [{"minimum": 1, "maximum": 1, "options": [self.side]}],
                {"ranges": {"protein_g": {"min": 1000}}},
            ).candidates,
            [],
        )
        duplicate = [
            {"minimum": 1, "maximum": 1, "options": [self.side]},
            {"minimum": 1, "maximum": 1, "options": [self.side]},
        ]
        self.assertEqual(self.api.construct(self.base, duplicate, {}).candidates, [])

    def test_us56_an_unknown_component_cannot_satisfy_a_minimum(self):
        unknown = {**self.side, "protein_g": None}
        result = self.api.construct(
            self.base,
            [{"minimum": 1, "maximum": 1, "options": [unknown]}],
            {"ranges": {"protein_g": {"min": 30}}},
        )
        self.assertTrue(result.complete)
        self.assertEqual(result.match_count, 0)

    def test_us56_maximum_only_range_keeps_an_eligible_complete_build(self):
        result = self.api.construct(
            self.base,
            [{"minimum": 1, "maximum": 1, "options": [self.side]}],
            {"ranges": {"calories_kcal": {"max": 1000}}},
        )
        self.assertEqual(result.candidates[0]["calories_kcal"], 520)
