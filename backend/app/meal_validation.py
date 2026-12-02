"""Independent validation of retrieved and constructed catalogue records."""

import re
from math import isfinite

# Culinary matching uses explicit menu names, not sugar content or dietary claims.
SWEET_NAME = r"(^|[^a-z])(cookies?|brownies?|muffins?|cup[ -]?cakes?|cakes?|pastr(y|ies)|parfaits?|smoothies?|milk[ -]?shakes?|ice[ -]?cream|gelato|sorbet|sundaes?|waffles?|pancakes?|french toast|cinnamon (roll|raisin)|desserts?|donuts?|doughnuts?|scones?|danish|acai|açaí|pudding)($|[^a-z])"
SAVORY_WAFFLE = r"waffle (fries|potato|chips)"

NUTRIENTS = (
    "calories_kcal",
    "protein_g",
    "carbs_g",
    "fat_g",
    "saturated_fat_g",
    "fiber_g",
    "sugars_g",
    "sodium_mg",
)


def labels(values):
    aliases = {
        "peanuts": "peanut",
        "eggs": "egg",
        "tree nut": "tree nuts",
        "gluten free": "gluten-free",
        "plant-based": "vegan",
    }
    return list(
        dict.fromkeys(
            aliases.get(str(v).strip().casefold(), str(v).strip().casefold())
            for v in values
        )
    )


def valid_candidate(row, query):
    if (
        not isinstance(row, dict)
        or not isinstance(row.get("id"), str)
        or not row["id"].strip()
        or not isinstance(row.get("item_name"), str)
        or not row["item_name"].strip()
        or not isinstance(row.get("location"), str)
        or not row["location"].strip()
    ):
        return False
    if row.get("kind") not in query.get("kinds", ["meal"]):
        return False
    if query.get("food_style") == "sweet" and (
        row.get("total_basis") != "complete"
        or not re.search(SWEET_NAME, row["item_name"].casefold())
        or re.search(SAVORY_WAFFLE, row["item_name"].casefold())
    ):
        return False
    if (
        query.get("location")
        and row["location"].casefold() != query["location"].casefold()
    ):
        return False
    if row["id"] in query.get("exclude_ids", []) or row["location"] in query.get(
        "excluded_locations", []
    ):
        return False
    if query.get("restrictions") and not isinstance(row.get("dietary"), dict):
        return False
    if any(
        row.get("dietary", {}).get(label) is not True or not row.get("metadata_source")
        for label in query.get("restrictions", [])
    ):
        return False
    if query.get("allergies") and (
        row.get("allergen_complete") is not True
        or not isinstance(row.get("allergens"), list)
        or any(not isinstance(value, str) for value in row["allergens"])
        or set(labels(row["allergens"])) & set(query["allergies"])
    ):
        return False
    ingredients = row.get("ingredients")
    if query.get("excluded_ingredients") or query.get("required_ingredients"):
        if not isinstance(ingredients, list) or any(
            not isinstance(value, str) for value in ingredients
        ):
            return False
        ingredient_text = " ".join(ingredients).casefold()
        if any(x in ingredient_text for x in query.get("excluded_ingredients", [])):
            return False
        if any(x not in ingredient_text for x in query.get("required_ingredients", [])):
            return False
    if (
        query.get("meal_exchange_only")
        and row.get("meal_exchange_status") != "eligible"
    ):
        return False
    if query.get("category") and row.get("category") != query["category"]:
        return False
    for field, bounds in query.get("ranges", {}).items():
        value = row.get(field)
        if type(value) not in (float, int) or not isfinite(value) or value < 0:
            return False
        if "min" in bounds and (
            value < bounds["min"]
            or (bounds.get("min_exclusive") and value == bounds["min"])
        ):
            return False
        if "max" in bounds and (
            value > bounds["max"]
            or (bounds.get("max_exclusive") and value == bounds["max"])
        ):
            return False
    return True
