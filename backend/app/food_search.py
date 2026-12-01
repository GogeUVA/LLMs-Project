"""Normalize source-backed foods and expose search and serving-size endpoints."""

import math
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Path, Query

from .usda_foods import fetch_usda

router = APIRouter(prefix="/api/foods")
NUTRIENTS = {
    "protein_g": (1003, "g", "protein"),
    "carbs_g": (1005, "g", "carbohydrates"),
    "fat_g": (1004, "g", "fat"),
    "calcium_mg": (1087, "mg", "calcium"),
    "iron_mg": (1089, "mg", "iron"),
    "potassium_mg": (1092, "mg", "potassium"),
    "vitamin_d_mcg": (1114, "ug", "vitaminD"),
}
COMMON_TYPES = ["Foundation", "SR Legacy", "Survey (FNDDS)"]
SUPPORTED_TYPES = [*COMMON_TYPES, "Branded"]


def number(value, *, positive=False):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if (
        not math.isfinite(value)
        or value < 0
        or value > 1e9
        or (positive and value == 0)
    ):
        return None
    return float(value)


def text(value):
    return (
        value.strip()
        if isinstance(value, str) and 0 < len(value.strip()) <= 500
        else None
    )


def unit(value):
    return (
        value.strip().lower().replace("μ", "u").replace("µ", "u").replace("mcg", "ug")
        if isinstance(value, str)
        else ""
    )


def normalize_food(food: dict) -> dict:
    identifier, name, data_type = (
        food.get("fdcId"),
        text(food.get("description")),
        food.get("dataType"),
    )
    if (
        isinstance(identifier, bool)
        or not isinstance(identifier, int)
        or identifier <= 0
        or not name
        or data_type not in SUPPORTED_TYPES
    ):
        raise ValueError("Invalid food identity")
    rows = food.get("foodNutrients", [])
    if not isinstance(rows, list):
        raise TypeError("Invalid food nutrients")
    values = {}
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("nutrient"), dict):
            continue
        nutrient = row["nutrient"]
        amount = number(row.get("amount"))
        if amount is not None:
            values[(nutrient.get("id"), unit(nutrient.get("unitName")))] = amount
    energy = next(
        (
            values[(key, "kcal")]
            for key in (1008, 2048, 2047)
            if (key, "kcal") in values
        ),
        None,
    )
    if energy is None and (1062, "kj") in values:
        energy = values[(1062, "kj")] / 4.184
    per_hundred = {
        "calories_kcal": energy,
        **{
            key: values.get((identifier, expected_unit))
            for key, (identifier, expected_unit, _) in NUTRIENTS.items()
        },
    }
    branded = data_type == "Branded"
    basis = unit(food.get("servingSizeUnit")) if branded else "g"
    if basis not in ("g", "ml"):
        raise ValueError("Unknown nutrition basis")

    def scaled(amount):
        result = {}
        for key, value in per_hundred.items():
            scaled_value = value * amount / 100 if value is not None else None
            result[key] = (
                round(scaled_value, 6) if number(scaled_value) is not None else None
            )
        return result

    portions = []
    serving_size = number(food.get("servingSize"), positive=True)
    if branded and serving_size is not None:
        household = text(food.get("householdServingFullText"))
        weight_label = f"{serving_size:g} {basis}"
        label = (
            f"{household} ({weight_label})"
            if household and household != weight_label
            else weight_label
        )
        nutrients = scaled(serving_size)
        labels = food.get("labelNutrients", {})
        if isinstance(labels, dict):
            for key, label_key in [
                ("calories_kcal", "calories"),
                *[(key, source[2]) for key, source in NUTRIENTS.items()],
            ]:
                record = labels.get(label_key)
                value = (
                    number(record.get("value")) if isinstance(record, dict) else None
                )
                if value is not None:
                    nutrients[key] = value
        portions.append({"id": "label", "label": label, "nutrients": nutrients})
    source_portions = food.get("foodPortions", [])
    if not branded and isinstance(source_portions, list):
        source_portions = [row for row in source_portions if isinstance(row, dict)]
        source_portions.sort(key=lambda row: number(row.get("sequenceNumber")) or 0)
        seen = set()
        for row in source_portions[:50]:
            weight, amount = (
                number(row.get("gramWeight"), positive=True),
                number(row.get("amount"), positive=True),
            )
            measure = row.get("measureUnit", {})
            measure_name = (
                text(measure.get("name")) if isinstance(measure, dict) else None
            )
            modifier = text(row.get("modifier")) or text(row.get("portionDescription"))
            words = [
                word
                for word in [
                    measure_name if measure_name != "undetermined" else None,
                    modifier,
                ]
                if word
            ]
            description = text(row.get("portionDescription"))
            if weight is None:
                continue
            if description:
                label = f"{description} ({weight:g} g)"
            elif amount is not None and words:
                label = f"{amount:g} {' '.join(words)} ({weight:g} g)"
            else:
                continue
            if label in seen or len(label) > 500:
                continue
            seen.add(label)
            portions.append(
                {"id": f"p{len(portions)}", "label": label, "nutrients": scaled(weight)}
            )
    for amount in (100, 1):
        label = f"{amount} {basis}"
        if not any(portion["label"] == label for portion in portions):
            portions.append(
                {"id": f"{basis}{amount}", "label": label, "nutrients": scaled(amount)}
            )
    return {
        "fdc_id": identifier,
        "name": name,
        "brand": text(food.get("brandName")) or text(food.get("brandOwner")),
        "source_url": f"https://fdc.nal.usda.gov/food-details/{identifier}/nutrients",
        "portions": portions,
    }


@router.get("/search")
async def search_foods(
    q: Annotated[str, Query(min_length=1, max_length=200)],
    page: Annotated[int, Query(ge=1, le=1000)] = 1,
    kind: Literal["all", "common", "branded"] = "all",
):
    query = q.strip()
    if not query:
        raise HTTPException(422, "Enter a food name or brand.")
    data_types = (
        COMMON_TYPES
        if kind == "common"
        else ["Branded"]
        if kind == "branded"
        else SUPPORTED_TYPES
    )
    result = await fetch_usda(
        "foods/search",
        body={
            "query": query,
            "pageSize": 20,
            "pageNumber": page,
            "dataType": data_types,
        },
    )
    rows = result.get("foods")
    if not isinstance(rows, list):
        raise HTTPException(502, "Couldn’t load food data.")
    foods, seen = [], set()
    for row in rows[:20]:
        if not isinstance(row, dict):
            continue
        identifier, name = row.get("fdcId"), text(row.get("description"))
        if (
            isinstance(identifier, bool)
            or not isinstance(identifier, int)
            or identifier <= 0
            or not name
            or row.get("dataType") not in SUPPORTED_TYPES
            or identifier in seen
        ):
            continue
        seen.add(identifier)
        foods.append(
            {
                "fdc_id": identifier,
                "name": name,
                "brand": text(row.get("brandName")) or text(row.get("brandOwner")),
                "data_type": row["dataType"],
            }
        )
    total_pages = number(result.get("totalPages"))
    return {
        "foods": foods,
        "page": page,
        "has_more": total_pages is not None and total_pages > page,
    }


@router.get("/{fdc_id}")
async def food_details(fdc_id: Annotated[int, Path(ge=1)]):
    result = await fetch_usda(f"food/{fdc_id}")
    try:
        if result.get("fdcId") != fdc_id:
            raise ValueError("Food identity mismatch")
        return normalize_food(result)
    except (ValueError, TypeError):
        raise HTTPException(502, "Couldn’t load food data.") from None
