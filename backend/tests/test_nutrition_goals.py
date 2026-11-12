import copy
import unittest

from fastapi.testclient import TestClient

from app.main import app

SURVEY = {
    "age": 21,
    "sex": "male",
    "height_inches": 70,
    "weight_lbs": 176.369809747902,
    "activity": "sedentary",
    "goal": "maintain",
    "pregnant_or_breastfeeding": False,
}


class NutritionGoalTests(unittest.TestCase):
    def calculate(self, **changes):
        body = {"mode": "estimate", "survey": copy.deepcopy(SURVEY), **changes}
        with TestClient(app) as client:
            return client.post("/api/nutrition/goals/calculate", json=body)

    def test_issue25_estimates_calories_from_imperial_measurements(self):
        response = self.calculate()
        self.assertEqual(response.status_code, 200)
        targets = response.json()["targets"]
        self.assertEqual(targets["calories_kcal"], 2174)
        self.assertAlmostEqual(targets["protein_g"], 108.7, places=1)
        self.assertAlmostEqual(targets["carbs_g"], 271.8, places=1)
        self.assertAlmostEqual(targets["fat_g"], 72.5, places=1)

    def test_issue25_loss_and_gain_apply_a_disclosed_250_calorie_adjustment(self):
        for goal, calories in (("lose", 1924), ("maintain", 2174), ("gain", 2424)):
            with self.subTest(goal=goal):
                response = self.calculate(survey={**SURVEY, "goal": goal})
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()["targets"]["calories_kcal"], calories)

    def test_issue25_activity_and_sex_change_the_calorie_estimate(self):
        for field, value, calories in (
            ("activity", "moderate", 2807),
            ("sex", "female", 1974),
        ):
            with self.subTest(field=field):
                response = self.calculate(survey={**SURVEY, field: value})
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()["targets"]["calories_kcal"], calories)

    def test_issue25_micro_targets_follow_age_and_sex_reference_boundaries(self):
        for age, sex, calcium, iron, potassium, vitamin_d in (
            (18, "male", 1300, 11, 3000, 15),
            (19, "male", 1000, 8, 3400, 15),
            (50, "female", 1000, 18, 2600, 15),
            (51, "female", 1200, 8, 2600, 15),
            (70, "male", 1000, 8, 3400, 15),
            (71, "male", 1200, 8, 3400, 20),
        ):
            with self.subTest(age=age, sex=sex):
                response = self.calculate(survey={**SURVEY, "age": age, "sex": sex})
                self.assertEqual(response.status_code, 200)
                targets = response.json()["targets"]
                for nutrient, expected in (
                    ("calcium_mg", calcium),
                    ("iron_mg", iron),
                    ("potassium_mg", potassium),
                    ("vitamin_d_mcg", vitamin_d),
                ):
                    self.assertEqual(targets[nutrient], expected)

    def test_issue25_estimate_has_a_method_and_floor_adjustment_is_visible(self):
        response = self.calculate(
            survey={
                **SURVEY,
                "age": 70,
                "sex": "female",
                "height_inches": 60,
                "weight_lbs": 100,
                "goal": "lose",
            }
        )
        self.assertEqual(response.status_code, 200)
        result = response.json()
        self.assertEqual(result["targets"]["calories_kcal"], 1200)
        self.assertTrue(result["calorie_floor_applied"])
        self.assertIn("Mifflin", result["method"])

    def test_issue25_rejects_ineligible_estimates(self):
        for changes in (
            {"age": 17},
            {"pregnant_or_breastfeeding": True},
            {"height_inches": 70, "weight_lbs": 90, "goal": "lose"},
        ):
            with self.subTest(changes=changes):
                self.assertEqual(
                    self.calculate(survey={**SURVEY, **changes}).status_code, 422
                )

    def test_issue25_rejects_missing_and_invalid_survey_values(self):
        for changes in (
            {"age": 21.5},
            {"sex": "unknown"},
            {"activity": "unknown"},
            {"goal": "rapid_loss"},
            {"height_inches": 0},
            {"weight_lbs": -1},
            {"age": True},
        ):
            with self.subTest(changes=changes):
                self.assertEqual(
                    self.calculate(survey={**SURVEY, **changes}).status_code, 422
                )
        for field in SURVEY:
            with self.subTest(missing=field):
                survey = {key: value for key, value in SURVEY.items() if key != field}
                self.assertEqual(self.calculate(survey=survey).status_code, 422)

    def test_issue25_custom_targets_do_not_require_disclosing_survey_details(self):
        response = self.calculate(
            mode="custom",
            survey=None,
            calories_kcal=2000,
            macro_percentages={"protein": 25, "carbs": 45, "fat": 30},
            micronutrients={
                "calcium_mg": 1000,
                "iron_mg": 18,
                "potassium_mg": 2600,
                "vitamin_d_mcg": 15,
            },
        )
        self.assertEqual(response.status_code, 200)
        targets = response.json()["targets"]
        self.assertEqual(targets["protein_g"], 125)
        self.assertEqual(targets["carbs_g"], 225)
        self.assertEqual(targets["fat_g"], 66.7)

    def test_issue25_macro_ratios_must_total_100_and_remain_nonnegative(self):
        for ratios in (
            {"protein": 20, "carbs": 20, "fat": 20},
            {"protein": -10, "carbs": 80, "fat": 30},
            {"protein": 110, "carbs": 0, "fat": -10},
        ):
            with self.subTest(ratios=ratios):
                self.assertEqual(
                    self.calculate(macro_percentages=ratios).status_code, 422
                )

    def test_issue25_custom_micro_targets_are_used_without_calorie_scaling(self):
        micronutrients = {
            "calcium_mg": 1100,
            "iron_mg": 10,
            "potassium_mg": 3000,
            "vitamin_d_mcg": 20,
        }
        response = self.calculate(micronutrients=micronutrients)
        self.assertEqual(response.status_code, 200)
        for field, value in micronutrients.items():
            self.assertEqual(response.json()["targets"][field], value)

    def test_issue25_invalid_custom_targets_are_rejected(self):
        for calories in (0, -100, 900, "2000", True):
            with self.subTest(calories=calories):
                response = self.calculate(
                    mode="custom",
                    survey=None,
                    calories_kcal=calories,
                    micronutrients={
                        "calcium_mg": 1000,
                        "iron_mg": 18,
                        "potassium_mg": 2600,
                        "vitamin_d_mcg": 15,
                    },
                )
                self.assertEqual(response.status_code, 422)
        self.assertEqual(
            self.calculate(micronutrients={"iron_mg": -1}).status_code, 422
        )

    def test_issue25_macro_calorie_rounding_stays_within_one_calorie(self):
        response = self.calculate()
        self.assertEqual(response.status_code, 200)
        values = response.json()["targets"]
        reconstructed = (
            4 * (values["protein_g"] + values["carbs_g"]) + 9 * values["fat_g"]
        )
        self.assertLessEqual(abs(reconstructed - values["calories_kcal"]), 1)
