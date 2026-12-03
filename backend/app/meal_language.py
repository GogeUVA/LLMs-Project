"""Shared wording and nutrient-unit normalization for meal requests."""

import re
from difflib import get_close_matches


class ConflictingNutrition(ValueError):
    """The request contains mutually exclusive numeric limits."""


FILLER = r"\b(help|find|me|a|an|the|meal|meals|food|option|options|recommend|recommendation|please|i|am|looking|want|would|could|you|like|give|suggest|where|can|get|lunch|dinner|breakfast|with|and|of|show|something|for|have|to|some|that|is)\b"


def normalize(text):
    clean = (
        text.strip()
        .casefold()
        .replace("’", "'")
        .replace("i'd", "i would")
        .strip(" .!?")
    )

    def diet_word(match):
        word = match[0]
        if word in ("vegen", "vagan", "vegann", "veagn"):
            return "vegan"
        if word.startswith("veg") and word.endswith(("ian", "arin", "rean")):
            matches = get_close_matches(word, ["vegetarian"], n=1, cutoff=0.8)
            if matches:
                return matches[0]
        return word

    return re.sub(r"\b[a-z]+\b", diet_word, clean)


def without_filler(text):
    return re.sub(FILLER, "", text).strip(" ,.?")


_FIELDS = {
    "protein": "protein_g",
    "carb": "carbs_g",
    "carbs": "carbs_g",
    "carbohydrate": "carbs_g",
    "carbohydrates": "carbs_g",
    "fat": "fat_g",
    "total fat": "fat_g",
    "saturated fat": "saturated_fat_g",
    "fiber": "fiber_g",
    "fibre": "fiber_g",
    "sugar": "sugars_g",
    "sugars": "sugars_g",
    "sodium": "sodium_mg",
    "calorie": "calories_kcal",
    "calories": "calories_kcal",
    "cal": "calories_kcal",
    "cals": "calories_kcal",
    "kcal": "calories_kcal",
    "kcals": "calories_kcal",
}
_DIRECTION = r"at least|at most|no more than|no less than|more than|less than|under|below|over|above|minimum(?: of)?|maximum(?: of)?|around|about|roughly|approximately|close to|near|exactly"
_NUMBER = r"(?:\d+(?:\.\d+)?|\.\d+)"
_UNIT = r"(?:milligrams?|mg|grams?|g|kcal)"
_NUTRIENT = "|".join(sorted(_FIELDS, key=len, reverse=True))
_FORWARD = re.compile(
    rf"(?<![\w.-])(?:(?P<direction>{_DIRECTION})\s+)?(?P<value>{_NUMBER})\s*(?P<unit>{_UNIT})?\s*(?:of\s+)?(?P<field>{_NUTRIENT})\b"
)
_REVERSE = re.compile(
    rf"\b(?P<field>{_NUTRIENT})\s*[:=]?\s*(?:(?P<direction>{_DIRECTION})\s+)?(?P<value>{_NUMBER})\s*(?P<unit>{_UNIT})?\b"
)


def extract_nutrition(text, intent):
    """Apply explicit amounts to an intent and return unconsumed wording.

    Bare and approximate amounts are soft targets. Only explicit limits impose
    bounds. Units are converted before either ranking or validation sees them.
    """
    matches = sorted(
        [*_FORWARD.finditer(text), *_REVERSE.finditer(text)], key=lambda m: m.start()
    )
    consumed = []
    for match in matches:
        if consumed and match.start() < consumed[-1][1]:
            continue
        field = _FIELDS[match["field"]]
        value = float(match["value"])
        unit = match["unit"]
        if field == "calories_kcal":
            if unit and unit != "kcal":
                continue
        elif unit == "kcal":
            continue
        elif unit:
            milligrams = unit.startswith("m")
            if field == "sodium_mg" and not milligrams:
                value *= 1000
            elif field != "sodium_mg" and milligrams:
                value /= 1000
        direction = match["direction"]
        if direction in (
            "at least",
            "no less than",
            "more than",
            "over",
            "above",
            "minimum",
            "minimum of",
            "at most",
            "no more than",
            "less than",
            "under",
            "below",
            "maximum",
            "maximum of",
            "exactly",
        ):
            bounds = intent.ranges.setdefault(field, {})
            intent.targets.pop(field, None)
            if direction == "exactly":
                bounds.update(
                    min=value, max=value, min_exclusive=False, max_exclusive=False
                )
            else:
                lower = direction in (
                    "at least",
                    "no less than",
                    "more than",
                    "over",
                    "above",
                    "minimum",
                    "minimum of",
                )
                key = "min" if lower else "max"
                bounds.update(
                    {
                        key: value,
                        key + "_exclusive": direction
                        in (
                            "more than",
                            "over",
                            "above",
                            "less than",
                            "under",
                            "below",
                        ),
                    }
                )
            low, high = bounds.get("min"), bounds.get("max")
            if (
                low is not None
                and high is not None
                and (
                    low > high
                    or (
                        low == high
                        and (bounds.get("min_exclusive") or bounds.get("max_exclusive"))
                    )
                )
            ):
                raise ConflictingNutrition()
        else:
            intent.targets[field] = value
            intent.ranges.pop(field, None)
            intent.sort = "target_distance"
        consumed.append(match.span())
    for start, end in reversed(consumed):
        text = text[:start] + " " + text[end:]
    return text
