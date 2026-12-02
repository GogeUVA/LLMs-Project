import asyncio
import copy
import os
import unittest
from unittest.mock import AsyncMock, patch

import httpx
from authenticated_client import AuthenticatedTestClient as TestClient

from app.main import app


def nutrient(identifier, amount, unit):
    return {"nutrient": {"id": identifier, "unitName": unit}, "amount": amount}


FOOD = {
    "fdcId": 101,
    "description": "Fixture banana",
    "dataType": "SR Legacy",
    "foodNutrients": [
        nutrient(1008, 100, "kcal"),
        nutrient(1003, 2, "g"),
        nutrient(1005, 20, "g"),
        nutrient(1004, 1, "g"),
        nutrient(1087, 10, "mg"),
        nutrient(1089, 0.5, "mg"),
        nutrient(1092, 300, "mg"),
    ],
    "foodPortions": [
        {
            "id": 10,
            "amount": 1,
            "modifier": "cup",
            "gramWeight": 150,
            "sequenceNumber": 1,
            "measureUnit": {"name": "undetermined"},
        }
    ],
}


def normalize(value):
    from app.food_search import normalize_food

    return normalize_food(copy.deepcopy(value))


class FoodNormalizationTests(unittest.TestCase):
    def test_issue27_scales_household_servings_from_reported_gram_weight(self):
        result = normalize(FOOD)
        self.assertEqual(result["fdc_id"], 101)
        self.assertIn("fdc.nal.usda.gov", result["source_url"])
        portion = result["portions"][0]
        self.assertEqual(portion["label"], "1 cup (150 g)")
        self.assertEqual(portion["nutrients"]["calories_kcal"], 150)
        self.assertEqual(portion["nutrients"]["protein_g"], 3)
        self.assertEqual(portion["nutrients"]["potassium_mg"], 450)
        self.assertIsNone(portion["nutrients"]["vitamin_d_mcg"])

    def test_issue27_survey_portions_use_the_published_description(self):
        food = {
            **FOOD,
            "dataType": "Survey (FNDDS)",
            "foodPortions": [
                {
                    "id": 11,
                    "modifier": "60343",
                    "portionDescription": "1 banana",
                    "gramWeight": 126,
                    "sequenceNumber": 1,
                }
            ],
        }
        result = normalize(food)
        self.assertEqual(result["portions"][0]["label"], "1 banana (126 g)")
        self.assertEqual(result["portions"][0]["nutrients"]["calories_kcal"], 126)

    def test_issue27_offers_weight_units_without_inventing_household_portions(self):
        result = normalize({**FOOD, "foodPortions": []})
        labels = [portion["label"] for portion in result["portions"]]
        self.assertIn("100 g", labels)
        self.assertIn("1 g", labels)
        self.assertNotIn("1 cup", labels)
        gram = next(p for p in result["portions"] if p["label"] == "1 g")
        self.assertEqual(gram["nutrients"]["calories_kcal"], 1)

    def test_issue27_branded_label_values_are_already_per_serving(self):
        food = {
            **FOOD,
            "dataType": "Branded",
            "brandOwner": "Fixture Brand",
            "foodPortions": [],
            "servingSize": 40,
            "servingSizeUnit": "g",
            "householdServingFullText": "1 bar",
            "labelNutrients": {
                "calories": {"value": 95},
                "protein": {"value": 7},
                "iron": {"value": 0},
            },
        }
        result = normalize(food)
        portion = result["portions"][0]
        self.assertEqual(result["brand"], "Fixture Brand")
        self.assertEqual(portion["label"], "1 bar (40 g)")
        self.assertEqual(portion["nutrients"]["calories_kcal"], 95)
        self.assertEqual(portion["nutrients"]["protein_g"], 7)
        self.assertEqual(portion["nutrients"]["iron_mg"], 0)
        self.assertEqual(portion["nutrients"]["carbs_g"], 8)

    def test_issue27_liquid_servings_preserve_milliliters_without_assuming_density(
        self,
    ):
        food = {
            **FOOD,
            "dataType": "Branded",
            "foodPortions": [],
            "servingSize": 240,
            "servingSizeUnit": "ml",
            "householdServingFullText": "1 cup",
            "labelNutrients": {"calories": {"value": 120}},
        }
        result = normalize(food)
        self.assertEqual(result["portions"][0]["label"], "1 cup (240 ml)")
        self.assertEqual(result["portions"][0]["nutrients"]["calories_kcal"], 120)
        labels = [p["label"] for p in result["portions"]]
        self.assertIn("100 ml", labels)
        self.assertNotIn("1 g", labels)
        self.assertNotIn("100 g", labels)

    def test_issue27_missing_nutrients_stay_unknown_and_documented_zero_survives(self):
        result = normalize({**FOOD, "foodNutrients": [nutrient(1003, 0, "g")]})
        nutrients = result["portions"][0]["nutrients"]
        self.assertEqual(nutrients["protein_g"], 0)
        self.assertIsNone(nutrients["calories_kcal"])
        self.assertIsNone(nutrients["fat_g"])

    def test_issue27_rejects_unusable_portion_weights(self):
        for weight in (0, -1, "150", True, float("inf")):
            with self.subTest(weight=weight):
                food = copy.deepcopy(FOOD)
                food["foodPortions"][0]["gramWeight"] = weight
                labels = [p["label"] for p in normalize(food)["portions"]]
                self.assertNotIn("1 cup (150 g)", labels)
                self.assertIn("100 g", labels)

    def test_issue27_negative_nonfinite_and_wrong_unit_nutrients_are_not_used(self):
        for item in (
            nutrient(1003, -1, "g"),
            nutrient(1003, "2", "g"),
            nutrient(1003, True, "g"),
            nutrient(1003, float("inf"), "g"),
            nutrient(1003, 2, "mg"),
        ):
            with self.subTest(item=item):
                result = normalize({**FOOD, "foodNutrients": [item]})
                self.assertIsNone(result["portions"][0]["nutrients"]["protein_g"])

    def test_issue27_distinct_energy_variants_are_not_added_together(self):
        result = normalize(
            {
                **FOOD,
                "foodNutrients": [
                    nutrient(1008, 100, "kcal"),
                    nutrient(2048, 99, "kcal"),
                    nutrient(1062, 418.4, "kJ"),
                ],
            }
        )
        self.assertEqual(result["portions"][0]["nutrients"]["calories_kcal"], 150)

    def test_issue27_converts_reported_kilojoules_only_when_kilocalories_are_missing(
        self,
    ):
        result = normalize({**FOOD, "foodNutrients": [nutrient(1062, 418.4, "kJ")]})
        self.assertAlmostEqual(
            result["portions"][0]["nutrients"]["calories_kcal"], 150, places=3
        )

    def test_issue27_rejects_missing_identity_and_unknown_nutrition_basis(self):
        for changes in (
            {"fdcId": None},
            {"description": " "},
            {"dataType": "Experimental"},
            {"dataType": "Branded", "servingSizeUnit": "oz", "servingSize": 2},
        ):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                normalize({**FOOD, **changes})

    def test_issue27_does_not_modify_the_provider_record(self):
        original = copy.deepcopy(FOOD)
        normalize(FOOD)
        self.assertEqual(FOOD, original)


class FoodEndpointTests(unittest.TestCase):
    def test_issue27_returns_search_names_brands_and_pagination(self):
        upstream = {
            "foods": [
                {
                    "fdcId": 101,
                    "description": "Fixture banana",
                    "dataType": "SR Legacy",
                },
                {
                    "fdcId": 102,
                    "description": "Fixture bar",
                    "brandOwner": "Fixture Brand",
                    "dataType": "Branded",
                },
            ],
            "currentPage": 1,
            "totalPages": 2,
        }
        with (
            patch(
                "app.food_search.fetch_usda",
                new_callable=AsyncMock,
                return_value=upstream,
            ),
            TestClient(app) as client,
        ):
            response = client.get(
                "/api/foods/search", params={"q": "banana", "page": 1, "kind": "all"}
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["foods"][0]["name"], "Fixture banana")
        self.assertEqual(response.json()["foods"][1]["brand"], "Fixture Brand")
        self.assertEqual(response.json()["page"], 1)
        self.assertTrue(response.json()["has_more"])

    def test_issue27_accepts_an_empty_search_result(self):
        with (
            patch(
                "app.food_search.fetch_usda",
                new_callable=AsyncMock,
                return_value={"foods": [], "totalPages": 0},
            ),
            TestClient(app) as client,
        ):
            response = client.get("/api/foods/search?q=unknown")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["foods"], [])
        self.assertFalse(response.json()["has_more"])

    def test_issue27_validates_query_and_pagination_before_provider_calls(self):
        with (
            patch("app.food_search.fetch_usda", new_callable=AsyncMock) as provider,
            TestClient(app) as client,
        ):
            for params in (
                {"q": " "},
                {"q": "x" * 201},
                {"q": "banana", "page": 0},
                {"q": "banana", "kind": "invalid"},
            ):
                with self.subTest(params=params):
                    self.assertEqual(
                        client.get("/api/foods/search", params=params).status_code, 422
                    )
            provider.assert_not_called()

    def test_issue27_returns_source_backed_food_details(self):
        with (
            patch(
                "app.food_search.fetch_usda", new_callable=AsyncMock, return_value=FOOD
            ),
            TestClient(app) as client,
        ):
            response = client.get("/api/foods/101")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["name"], "Fixture banana")
        self.assertTrue(response.json()["portions"])

    def test_issue27_rejects_nonpositive_and_noninteger_food_ids(self):
        with TestClient(app) as client:
            for identifier in ("0", "-1", "1.5", "not-a-food"):
                with self.subTest(identifier=identifier):
                    self.assertEqual(
                        client.get("/api/foods/" + identifier).status_code, 422
                    )

    def test_issue27_withholds_malformed_or_mismatched_details(self):
        with TestClient(app) as client:
            for payload in (
                {},
                {**FOOD, "fdcId": 102},
                {**FOOD, "foodNutrients": "invalid"},
            ):
                with (
                    self.subTest(payload=payload),
                    patch(
                        "app.food_search.fetch_usda",
                        new_callable=AsyncMock,
                        return_value=payload,
                    ),
                ):
                    self.assertEqual(client.get("/api/foods/101").status_code, 502)


class USDAProviderTests(unittest.TestCase):
    def call(self, transport):
        from app.usda_foods import fetch_usda

        return asyncio.run(
            fetch_usda(
                "foods/search",
                body={"query": "banana", "pageSize": 20},
                transport=transport,
            )
        )

    @patch.dict(os.environ, {"USDA_API_KEY": "fixture-usda-key"})
    def test_issue27_sends_the_key_only_to_usda_from_the_server(self):
        def handler(request):
            self.assertEqual(request.url.host, "api.nal.usda.gov")
            self.assertEqual(request.url.params["api_key"], "fixture-usda-key")
            self.assertEqual(request.method, "POST")
            return httpx.Response(200, json={"foods": []})

        self.assertEqual(self.call(httpx.MockTransport(handler)), {"foods": []})

    def test_issue27_missing_credentials_fail_without_a_network_request(self):
        called = []
        with (
            patch.dict(os.environ, {"USDA_API_KEY": ""}),
            self.assertRaises(Exception) as failure,
        ):
            self.call(httpx.MockTransport(lambda request: called.append(request)))
        self.assertEqual(getattr(failure.exception, "status_code", None), 503)
        self.assertEqual(called, [])

    @patch.dict(os.environ, {"USDA_API_KEY": "fixture-usda-key"})
    def test_issue27_maps_provider_errors_without_leaking_keys_or_diagnostics(self):
        for upstream, expected in (
            (401, 503),
            (403, 503),
            (404, 404),
            (429, 503),
            (500, 502),
            (302, 502),
        ):
            with self.subTest(status=upstream):
                transport = httpx.MockTransport(
                    lambda request, status=upstream: httpx.Response(
                        status, json={"error": "private fixture-usda-key diagnostic"}
                    )
                )
                with self.assertRaises(Exception) as failure:
                    self.call(transport)
                self.assertEqual(
                    getattr(failure.exception, "status_code", None), expected
                )
                self.assertNotIn("fixture-usda-key", str(failure.exception))
                self.assertNotIn("private", str(failure.exception))

    @patch.dict(os.environ, {"USDA_API_KEY": "fixture-usda-key"})
    def test_issue27_handles_timeout_network_failure_and_invalid_json(self):
        def timeout(request):
            raise httpx.ReadTimeout("private fixture-usda-key", request=request)

        def unavailable(request):
            raise httpx.ConnectError("private fixture-usda-key", request=request)

        for handler, expected in (
            (timeout, 504),
            (unavailable, 503),
            (lambda request: httpx.Response(200, text="invalid JSON"), 502),
        ):
            with self.subTest(status=expected), self.assertRaises(Exception) as failure:
                self.call(httpx.MockTransport(handler))
            self.assertEqual(getattr(failure.exception, "status_code", None), expected)
            self.assertNotIn("fixture-usda-key", str(failure.exception))


if __name__ == "__main__":
    unittest.main()
