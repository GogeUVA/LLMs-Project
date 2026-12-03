"""Repeatable source ingestion for #44. Importing data never certifies it."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import unicodedata
from decimal import Decimal, InvalidOperation
from pathlib import Path

COLUMNS = {
    "Calories (kcal)": "calories_kcal",
    "Protein (g)": "protein_g",
    "Carbohydrates (g)": "carbs_g",
    "Total fat (g)": "fat_g",
    "Saturated fat (g)": "saturated_fat_g",
    "Fiber (g)": "fiber_g",
    "Total sugar (g)": "sugars_g",
    "Sodium (mg)": "sodium_mg",
}
HEADERS = ["Location", "Menu item", "Variant", "Row type", "Serving size", *COLUMNS]
LEGACY_FIELDS = {
    "carbs_g": "total_carbohydrate_g",
    "fat_g": "total_fat_g",
    "fiber_g": "dietary_fiber_g",
    "sugars_g": "total_sugars_g",
}


def normalize(value: str | None) -> str:
    text = value or ""
    for old, new in [
        ("‚Äôs", "’s"),
        ("‚Äô", "’"),
        ("‚Äì", "–"),
        ("‚Äî", "—"),
        ("â€™", "’"),
        ("Â", ""),
    ]:
        text = text.replace(old, new)
    return " ".join(unicodedata.normalize("NFKC", text).split())


def identifier(*values: str) -> str:
    return hashlib.sha256(
        "|".join(normalize(v).casefold() for v in values).encode()
    ).hexdigest()[:32]


def numeric(value: str) -> float | None:
    if not value.strip():
        return None
    try:
        number = Decimal(value)
        if not number.is_finite() or number < 0 or number > 1e9:
            raise ValueError("Nutrition must be finite and nonnegative.")
        return float(number)
    except InvalidOperation:
        raise ValueError("Invalid nutrition value.") from None


def classification(
    name: str, variant: str, serving: str, row_type: str
) -> tuple[str, str, str]:
    text = f"{name} {variant} {serving}".casefold()
    if row_type == "Side" or name.casefold() == "sides":
        return "side", "side", "component"
    if row_type == "Supplemental option" or re.search(
        r"\b(toppings?|add.ins?|dipping sauce|sauces?|shmear)\b",
        f"{name} {variant}".casefold(),
    ):
        return "component", "component", "additive"
    if re.search(r"base.only|bowl only.*exclude|no toppings|without toppings", text):
        return "base", "bowl", "base"
    if re.search(r"\b(combo|combination|platter)\b|dumplings &", name.casefold()):
        return (
            "meal",
            "bowl" if "bowl" in text or "dumpling" in text else "meal",
            "complete",
        )
    if re.search(
        r"fl oz|\b(latte|coffee|brew|chai|lemonade|tea|smoothie|milkshake|juice|gatorade|drink|matcha|cappuccino|americano|espresso)\b",
        text,
    ):
        return "beverage", "drink", "complete"
    if re.search(r"\b(bowl|salad)\b", text):
        return "meal", "bowl" if "bowl" in text else "salad", "complete"
    if (
        re.search(
            r"\b(sandwich|wrap|sub|hero|burger|grilled cheese|pita|burrito|quesadilla|tacos|nachos|tenders|nuggets|dumplings)\b",
            text,
        )
        or serving.casefold() == "1 sandwich"
    ):
        return (
            "meal",
            "sandwich"
            if re.search(r"sandwich|wrap|sub|hero|burger|pita", text)
            else "meal",
            "complete",
        )
    return "snack", "snack", "complete"


def quality(row: dict) -> list[str]:
    flags = []

    def exceeds(a, b):
        return row[a] is not None and row[b] is not None and row[a] > row[b]

    if exceeds("sugars_g", "carbs_g"):
        flags.append("sugars_exceed_carbohydrates")
    if exceeds("saturated_fat_g", "fat_g"):
        flags.append("saturated_fat_exceeds_total_fat")
    if row["saturated_fat_g"] == row["fat_g"] and (row["fat_g"] or 0) >= 20:
        flags.append("saturated_fat_equals_total_fat")
    text = (row["item_name"] + " " + row["variant"]).casefold()
    if (
        "bacon grilled cheese" in text
        and "double bacon" in text
        and (row["carbs_g"] or 0) < 10
    ):
        flags.append("carbohydrate_outlier")
    if "vegan" in text and "milk" in row["serving_description"].casefold():
        flags.append("assumed_dairy_in_vegan_named_combo")
    if re.search(
        r"assum|estim|~|unknown|not stated|unstated",
        row["serving_description"],
        re.IGNORECASE,
    ):
        flags.append("serving_basis_uncertain")
    return flags


def prepare_import(
    csv_path: Path,
    *,
    legacy_path: Path | None = None,
    metadata_path: Path | None = None,
    rules_path: Path | None = None,
) -> dict:
    variants, errors, duplicates, seen = [], [], 0, {}
    content = csv_path.read_bytes()
    with csv_path.open(encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        if reader.fieldnames != HEADERS:
            raise ValueError("Menu columns must match the documented CSV schema.")
        for line, original in enumerate(reader, 2):
            try:
                if None in original or any(original.get(k) is None for k in HEADERS):
                    raise ValueError("Incorrect column count.")
                clean = {k: normalize(original[k]) for k in HEADERS}
                if any(not clean[k] for k in ("Location", "Menu item", "Serving size")):
                    raise ValueError("Location, item and serving are required.")
                if clean["Row type"] not in (
                    "Menu item",
                    "Side",
                    "Supplemental option",
                ):
                    raise ValueError("Unknown row type.")
                key = identifier(
                    *(clean[k] for k in HEADERS[:3]), clean["Serving size"]
                )
                if key in seen:
                    if seen[key] == original:
                        duplicates += 1
                        continue
                    raise ValueError("Conflicting duplicate variant.")
                kind, category, basis = classification(
                    clean["Menu item"],
                    clean["Variant"],
                    clean["Serving size"],
                    clean["Row type"],
                )
                row = {
                    "id": key,
                    "location_id": identifier(clean["Location"]),
                    "item_id": identifier(clean["Location"], clean["Menu item"]),
                    "location": clean["Location"],
                    "item_name": clean["Menu item"],
                    "variant": clean["Variant"],
                    "row_type": clean["Row type"],
                    "serving_description": clean["Serving size"],
                    "kind": kind,
                    "category": category,
                    "total_basis": basis,
                    "nutrition_status": "unverified",
                    "meal_exchange_status": "unknown",
                    "ingredients": None,
                    "allergens": None,
                    "allergen_complete": False,
                    "dietary": {},
                    "metadata_source": None,
                    "source_row": line,
                    "original": original,
                    "legacy_record": None,
                    **{
                        field: numeric(original[column])
                        for column, field in COLUMNS.items()
                    },
                }
                row["quality_warnings"] = quality(row)
                seen[key] = original
                variants.append(row)
            except ValueError as exc:
                errors.append({"row": line, "reason": str(exc)})
    source_rows = reader.line_num - 1
    if legacy_path:
        content += legacy_path.read_bytes()
        legacy = json.loads(legacy_path.read_text())
        for item in legacy["items"]:
            row = {
                "id": item["id"],
                "location_id": identifier(item["location"]),
                "item_id": identifier(item["location"], item["name"]),
                "location": item["location"],
                "item_name": item["name"],
                "variant": "Original menu serving",
                "row_type": "Menu item",
                "serving_description": f"{item['serving_size']['amount']} {item['serving_size']['unit']}",
                "kind": "meal",
                "category": "bowl" if "Bowl" in item["name"] else "sandwich",
                "total_basis": "complete",
                "nutrition_status": "documented",
                "meal_exchange_status": "unknown",
                "ingredients": item.get("ingredients"),
                "allergens": item.get("allergens"),
                "allergen_complete": False,
                "dietary": item.get("dietary", {}),
                "metadata_source": None,
                "source_row": None,
                "original": item,
                "legacy_record": {
                    **item,
                    "provenance": {
                        field: {
                            "kind": "documented",
                            "source_name": legacy["source_document"],
                            "source_url": legacy["source_url"],
                            "source_updated": legacy.get("source_updated"),
                            "source_page": item.get(
                                "source_page", legacy.get("source_page")
                            ),
                        }
                        for field in [*item["nutrition"], "serving_size"]
                    },
                },
                **{
                    field: item["nutrition"].get(LEGACY_FIELDS.get(field, field))
                    for field in COLUMNS.values()
                },
            }
            row["quality_warnings"] = quality(row)
            variants.append(row)
    if metadata_path:
        content += metadata_path.read_bytes()
        metadata = json.loads(metadata_path.read_text())
        for row in variants:
            overlay = metadata.get(row["id"])
            if overlay:
                if not overlay.get("source_url", "").startswith("https://"):
                    raise ValueError("Dietary metadata requires an HTTPS source.")
                for field in (
                    "dietary",
                    "ingredients",
                    "allergens",
                    "allergen_complete",
                ):
                    if field in overlay:
                        row[field] = overlay[field]
                row["metadata_source"] = overlay["source_url"]
    locations = {
        r["location_id"]: {
            "id": r["location_id"],
            "name": r["location"],
            "aliases": [
                normalize(r["location"].split(" - ")[0].split(" at ")[0]).casefold()
            ],
        }
        for r in variants
    }
    items = {
        r["item_id"]: {
            "id": r["item_id"],
            "location_id": r["location_id"],
            "name": r["item_name"],
        }
        for r in variants
    }
    groups, options = [], []
    if rules_path:
        content += rules_path.read_bytes()
        rules = json.loads(rules_path.read_text())
        for group in rules["groups"]:
            if (
                not group["source_url"].startswith("https://")
                or not 0 <= group["minimum"] <= group["maximum"] <= 10
            ):
                raise ValueError("Invalid sourced component rule.")
            group_id = identifier(group["location"], group["name"])
            groups.append(
                {
                    "id": group_id,
                    "location_id": identifier(group["location"]),
                    "name": group["name"],
                    "minimum": group["minimum"],
                    "maximum": group["maximum"],
                    "source_url": group["source_url"],
                }
            )
            for row in variants:
                if (
                    row["location"] == group["location"]
                    and row["variant"] in group["variant_labels"]
                ):
                    options.append(
                        {"group_id": group_id, "variant_id": row["id"], "quantity": 1}
                    )
            if (
                sum(option["group_id"] == group_id for option in options)
                < group["minimum"]
            ):
                raise ValueError("Not enough source components for a required group.")
    return {
        "import_id": hashlib.sha256(b"menu-import-v1\0" + content).hexdigest(),
        "source_name": csv_path.name,
        "groups": groups,
        "options": options,
        "locations": list(locations.values()),
        "items": list(items.values()),
        "variants": variants,
        "report": {
            "source_rows": source_rows,
            "accepted": len(variants),
            "duplicates": duplicates,
            "rejected": len(errors),
            "errors": errors,
            "warnings": [
                {"id": r["id"], "row": r["source_row"], "flags": r["quality_warnings"]}
                for r in variants
                if r["quality_warnings"]
            ],
        },
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path)
    parser.add_argument("--legacy", type=Path)
    parser.add_argument("--metadata", type=Path)
    parser.add_argument("--rules", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--sql", type=Path)
    args = parser.parse_args()
    batch = prepare_import(
        args.csv,
        legacy_path=args.legacy,
        metadata_path=args.metadata,
        rules_path=args.rules,
    )
    args.output.write_text(json.dumps(batch, ensure_ascii=False, indent=2) + "\n")
    if args.sql:
        payload = json.dumps(batch, ensure_ascii=False, separators=(",", ":")).replace(
            "'", "''"
        )
        args.sql.write_text(
            "begin;\nselect public.import_menu_catalogue('"
            + payload
            + "'::jsonb);\ncommit;\n"
        )
    print(json.dumps({k: v for k, v in batch["report"].items() if k != "warnings"}))


if __name__ == "__main__":
    main()
