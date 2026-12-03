"""Acceptance tests for #44 catalogue ingestion."""

import csv
import importlib
import tempfile
import unittest
from pathlib import Path

HEADERS = [
    "Location",
    "Menu item",
    "Variant",
    "Row type",
    "Serving size",
    "Calories (kcal)",
    "Protein (g)",
    "Carbohydrates (g)",
    "Total fat (g)",
    "Saturated fat (g)",
    "Fiber (g)",
    "Total sugar (g)",
    "Sodium (mg)",
]


class MenuImportTests(unittest.TestCase):
    def setUp(self):
        self.api = importlib.import_module("app.menu_import")
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "menu.csv"

    def write(self, rows, headers=HEADERS):
        with self.path.open("w", newline="", encoding="utf-8") as file:
            csv.writer(file).writerows([headers, *rows])

    def row(self, **changes):
        row = dict(
            zip(
                HEADERS,
                [
                    "Cafe",
                    "Bowl",
                    "Small",
                    "Menu item",
                    "1 bowl",
                    400,
                    25.5,
                    40,
                    10,
                    2,
                    3,
                    5,
                    600,
                ],
            )
        )
        row.update(changes)
        return [row.get(h) for h in HEADERS]

    def test_us56_preserves_fractional_values_and_unknowns_without_verifying(self):
        self.write([self.row(**{"Protein (g)": 25.5, "Sodium (mg)": ""})])
        row = self.api.prepare_import(self.path)["variants"][0]
        self.assertEqual(row["protein_g"], 25.5)
        self.assertIsNone(row["sodium_mg"])
        self.assertEqual(row["nutrition_status"], "unverified")
        self.assertEqual(row["meal_exchange_status"], "unknown")
        self.assertIsNone(row["allergens"])
        self.assertEqual(row["dietary"], {})
        self.assertEqual(row["original"]["Protein (g)"], "25.5")

    def test_us56_ids_are_repeatable_and_distinct_variants_survive(self):
        one = self.row()
        self.write([one, self.row(Variant="Large"), one])
        a = self.api.prepare_import(self.path)
        self.assertEqual(a, self.api.prepare_import(self.path))
        self.assertEqual(len(a["variants"]), 2)
        self.assertEqual(len({r["id"] for r in a["variants"]}), 2)
        self.assertEqual(a["report"]["duplicates"], 1)

    def test_us56_rejects_conflicting_duplicates_bad_numbers_and_missing_names(self):
        self.write(
            [
                self.row(),
                self.row(**{"Calories (kcal)": 500}),
                self.row(**{"Menu item": "Invalid", "Protein (g)": "NaN"}),
                self.row(Location=""),
            ]
        )
        batch = self.api.prepare_import(self.path)
        self.assertEqual(batch["report"]["rejected"], 3)
        self.assertEqual(len(batch["variants"]), 1)
        self.write([self.row()], HEADERS[:-1])
        with self.assertRaises(ValueError):
            self.api.prepare_import(self.path)

    def test_us56_normalizes_encoding_without_changing_original(self):
        self.write(
            [
                self.row(
                    **{
                        "Location": "  Jamal‚Äôs  Chicken ",
                        "Serving size": "16‚Äì20 fl oz",
                    }
                )
            ]
        )
        row = self.api.prepare_import(self.path)["variants"][0]
        self.assertEqual(row["location"], "Jamal’s Chicken")
        self.assertEqual(row["serving_description"], "16–20 fl oz")
        self.assertIn("‚Äì", row["original"]["Serving size"])

    def test_us56_flags_contradictory_nutrition_and_assumed_milk(self):
        self.write(
            [
                self.row(
                    **{
                        "Menu item": "Iced Ube Matcha Latte",
                        "Carbohydrates (g)": 9,
                        "Total sugar (g)": 25,
                    }
                ),
                self.row(
                    **{
                        "Menu item": "Breakfast Grilled Three Cheese",
                        "Variant": "Double bacon",
                        "Saturated fat (g)": 57,
                        "Total fat (g)": 57,
                    }
                ),
                self.row(
                    **{
                        "Menu item": "Bacon Grilled Cheese",
                        "Variant": "Double bacon",
                        "Carbohydrates (g)": 4,
                    }
                ),
                self.row(
                    **{
                        "Location": "Rookies",
                        "Menu item": "Vegan Cookie Combo",
                        "Serving size": "2 cookies + whole milk assumed",
                    }
                ),
            ]
        )
        rows = self.api.prepare_import(self.path)["variants"]
        self.assertIn("sugars_exceed_carbohydrates", rows[0]["quality_warnings"])
        self.assertIn("saturated_fat_equals_total_fat", rows[1]["quality_warnings"])
        self.assertIn("carbohydrate_outlier", rows[2]["quality_warnings"])
        self.assertIsNot(rows[3]["dietary"].get("vegan"), True)
        self.assertIn("assumed_dairy_in_vegan_named_combo", rows[3]["quality_warnings"])
        self.assertEqual(rows[0]["carbs_g"], 9)

    def test_us56_imports_all_source_values_and_legacy_records(self):
        root = Path(__file__).resolve().parents[1] / "data/nutrition"
        batch = self.api.prepare_import(
            root / "uva_meal_nutrition.csv", legacy_path=root / "halal_shack.json"
        )
        self.assertEqual(batch["report"]["source_rows"], 1248)
        self.assertEqual(batch["report"]["rejected"], 0)
        self.assertEqual(len(batch["locations"]), 19)
        row = next(
            r for r in batch["variants"] if r["id"] == "halal-shack-falafel-pita"
        )
        self.assertEqual(row["calories_kcal"], 640)
        self.assertEqual(row["nutrition_status"], "documented")
        self.assertIn("serving_size", row["legacy_record"])
        combo = next(
            r
            for r in batch["variants"]
            if r["location"] == "Got Dumplings"
            and r["item_name"] == "5-Piece Dumplings & 1 Side"
            and r["variant"] == "Pork + Fried rice"
        )
        self.assertEqual(combo["calories_kcal"], 655)
        self.assertEqual(combo["total_basis"], "complete")
        self.assertNotEqual(combo["kind"], "component")

    def test_us56_preserves_source_nutrient_totals_and_base_topping_roles(self):
        root = Path(__file__).resolve().parents[1] / "data/nutrition"
        rows = self.api.prepare_import(root / "uva_meal_nutrition.csv")["variants"]
        expected = [
            422220.7,
            14870.4,
            49722,
            17543.7,
            6735.2,
            2559.5,
            24842.6,
            627569.4,
        ]
        for field, total in zip(self.api.COLUMNS.values(), expected):
            self.assertAlmostEqual(
                sum(row[field] or 0 for row in rows), total, places=5
            )
        for row in rows:
            if row["location"] == "Blenz Bowls" and row["variant"] == "Base only":
                self.assertEqual(row["kind"], "base")
            if row["location"] == "Blenz Bowls" and row["variant"] == "Bowl topping":
                self.assertEqual(row["kind"], "component")

    def test_us56_imports_sourced_component_rules_without_turning_bases_into_meals(
        self,
    ):
        root = Path(__file__).resolve().parents[1] / "data/nutrition"
        batch = self.api.prepare_import(
            root / "uva_meal_nutrition.csv",
            metadata_path=root / "dietary_metadata.json",
            rules_path=root / "component_rules.json",
        )
        toppings = next(
            group for group in batch["groups"] if group["name"] == "Bowl toppings"
        )
        self.assertEqual((toppings["minimum"], toppings["maximum"]), (5, 5))
        self.assertTrue(toppings["source_url"].startswith("https://cdn.shopify.com/"))
        self.assertGreater(len(batch["options"]), 10)
        self.assertTrue(
            all(
                r["kind"] == "base"
                for r in batch["variants"]
                if r["location"] == "Blenz Bowls" and r["variant"] == "Base only"
            )
        )

    def test_us56_reports_malformed_rows_and_invalid_numeric_text(self):
        self.write(
            [
                self.row(**{"Protein (g)": "not-a-number"}),
                self.row(**{"Row type": "unknown"}),
                self.row()[:-1],
                self.row(**{"Saturated fat (g)": 12}),
            ]
        )
        result = self.api.prepare_import(self.path)
        self.assertEqual(result["report"]["rejected"], 3)
        self.assertIn(
            "saturated_fat_exceeds_total_fat", result["variants"][0]["quality_warnings"]
        )

    def test_us56_rejects_unsourced_metadata_and_impossible_component_rules(self):
        import json

        self.write([self.row()])
        item = self.api.prepare_import(self.path)["variants"][0]
        metadata = Path(self.tmp.name) / "metadata.json"
        metadata.write_text(
            json.dumps(
                {
                    item["id"]: {
                        "source_url": "javascript:bad",
                        "dietary": {"vegan": True},
                    }
                }
            )
        )
        with self.assertRaises(ValueError):
            self.api.prepare_import(self.path, metadata_path=metadata)
        rules = Path(self.tmp.name) / "rules.json"
        for low, high, url in [
            (2, 1, "https://example.invalid"),
            (1, 1, "http://example.invalid"),
            (2, 2, "https://example.invalid"),
        ]:
            rules.write_text(
                json.dumps(
                    {
                        "groups": [
                            {
                                "location": "Cafe",
                                "name": "Toppings",
                                "minimum": low,
                                "maximum": high,
                                "source_url": url,
                                "variant_labels": ["missing"],
                            }
                        ]
                    }
                )
            )
            with self.assertRaises(ValueError):
                self.api.prepare_import(self.path, rules_path=rules)

    def test_us56_cli_writes_recoverable_batch_and_transactional_sql(self):
        import io
        import json
        import runpy
        import sys
        from contextlib import redirect_stdout
        from unittest.mock import patch

        self.write([self.row(**{"Menu item": "Chef's bowl"})])
        output = Path(self.tmp.name) / "batch.json"
        sql = Path(self.tmp.name) / "import.sql"
        stdout = io.StringIO()
        with (
            patch.object(
                sys,
                "argv",
                [
                    "menu_import",
                    str(self.path),
                    "--output",
                    str(output),
                    "--sql",
                    str(sql),
                ],
            ),
            redirect_stdout(stdout),
        ):
            runpy.run_path(self.api.__file__, run_name="__main__")
        self.assertEqual(json.loads(stdout.getvalue())["accepted"], 1)
        self.assertEqual(
            json.loads(output.read_text())["variants"][0]["item_name"], "Chef's bowl"
        )
        self.assertTrue(sql.read_text().startswith("begin;"))
        self.assertIn("Chef''s bowl", sql.read_text())
        self.assertTrue(sql.read_text().endswith("commit;\n"))
