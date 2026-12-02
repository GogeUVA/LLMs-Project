"""Bounded additive meal construction without materializing a Cartesian product."""

import json
from dataclasses import dataclass
from decimal import Decimal
from hashlib import sha256
from itertools import combinations

from .meal_validation import NUTRIENTS, valid_candidate


@dataclass
class ConstructionResult:
    candidates: list[dict]
    complete: bool
    visited: int
    match_count: int = 0


def construct(
    base: dict, groups: list[dict], query: dict, *, max_nodes: int = 5000, best_key=None
) -> ConstructionResult:
    if base.get("total_basis") != "base":
        raise ValueError("Complete meal totals cannot receive implicit additions.")
    if max_nodes < 1 or max_nodes > 100000:
        raise ValueError("Invalid construction budget.")
    compatibility = {
        key: value
        for key, value in query.items()
        if key in ("location", "restrictions", "allergies", "excluded_ingredients")
    }
    compatibility["kinds"] = ["base", "component", "side"]
    if not valid_candidate(base, compatibility):
        return ConstructionResult([], True, 0)
    cleaned = []
    for group in groups:
        low, high = group["minimum"], group["maximum"]
        if not (0 <= low <= high <= 10):
            raise ValueError("Invalid component counts.")
        if any(row["location"] != base["location"] for row in group["options"]):
            raise ValueError("Components must belong to the meal location.")
        options = [
            row for row in group["options"] if valid_candidate(row, compatibility)
        ]
        if len(options) < low:
            return ConstructionResult([], True, 0)
        cleaned.append({**group, "options": options})
    contributions = {
        row["id"]: {
            key: None
            if row.get(key) is None
            else Decimal(str(row[key])) * Decimal(str(row.get("quantity", 1)))
            for key in NUTRIENTS
        }
        for row in [base, *[option for group in cleaned for option in group["options"]]]
    }
    found = []
    match_count = 0
    visited = 0
    complete = True

    def total(rows, key):
        values = [contributions[row["id"]][key] for row in rows]
        if any(value is None for value in values):
            return None
        return float(sum(values, Decimal(0)))

    def over(rows):
        for key, bounds in query.get("ranges", {}).items():
            amount = total(rows, key)
            if (
                amount is not None
                and "max" in bounds
                and (
                    amount > bounds["max"]
                    or (bounds.get("max_exclusive") and amount == bounds["max"])
                )
            ):
                return True
        return False

    def build(index, rows):
        nonlocal visited, complete, match_count
        if over(rows):
            return
        for key, bounds in query.get("ranges", {}).items():
            if "min" not in bounds:
                continue
            amount = total(rows, key)
            if amount is None:
                continue
            possible = Decimal(str(amount))
            known = True
            for group in cleaned[index:]:
                values = [
                    Decimal(str(option[key])) * Decimal(str(option.get("quantity", 1)))
                    for option in group["options"]
                    if option.get(key) is not None
                ]
                if len(values) != len(group["options"]):
                    known = False
                    break
                possible += sum(
                    sorted(values, reverse=True)[: group["maximum"]], Decimal(0)
                )
            if known and (
                possible < Decimal(str(bounds["min"]))
                or (
                    bounds.get("min_exclusive")
                    and possible == Decimal(str(bounds["min"]))
                )
            ):
                return
        visited += 1
        if index < len(cleaned):
            group = cleaned[index]
            for count in range(
                group["minimum"], min(group["maximum"], len(group["options"])) + 1
            ):
                for selection in combinations(group["options"], count):
                    if len({row["id"] for row in [*rows, *selection]}) != len(
                        rows
                    ) + len(selection):
                        continue
                    if visited >= max_nodes:
                        complete = False
                        return
                    build(index + 1, [*rows, *selection])
            return
        signature = json.dumps(
            [(row.get("import_id"), row["id"], row.get("quantity", 1)) for row in rows],
            separators=(",", ":"),
        )
        dietary = {}
        for label in set().union(*(row.get("dietary", {}) for row in rows)):
            values = [row.get("dietary", {}).get(label) for row in rows]
            dietary[label] = (
                False
                if False in values
                else True
                if all(value is True for value in values)
                else None
            )
        candidate = {
            **base,
            "id": "build-" + sha256(signature.encode()).hexdigest()[:40],
            "serving_description": base.get("serving_description", "1 bowl")
            + " with "
            + ", ".join(row["item_name"] for row in rows[1:]),
            "kind": "meal",
            "total_basis": "complete",
            "variant": " + ".join(row["item_name"] for row in rows[1:]),
            "configuration": [
                {
                    "id": row["id"],
                    "name": row["item_name"],
                    "quantity": row.get("quantity", 1),
                }
                for row in rows
            ],
            **{key: total(rows, key) for key in NUTRIENTS},
            "dietary": dietary,
            "metadata_source": base.get("metadata_source")
            if all(row.get("metadata_source") for row in rows)
            else None,
            "allergens": sorted(
                {a for row in rows for a in row.get("allergens") or []}
            ),
            "allergen_complete": all(row.get("allergen_complete") for row in rows),
            "ingredients": [i for row in rows for i in row["ingredients"]]
            if all(row.get("ingredients") is not None for row in rows)
            else None,
            "nutrition_status": "documented"
            if all(row.get("nutrition_status") == "documented" for row in rows)
            else "unverified",
            "quality_warnings": list(
                dict.fromkeys(
                    flag for row in rows for flag in row.get("quality_warnings", [])
                )
            ),
        }
        if valid_candidate(candidate, query):
            match_count += 1
            if best_key is None:
                found.append(candidate)
            elif not found or best_key(candidate) < best_key(found[0]):
                found[:] = [candidate]

    build(0, [base])
    return ConstructionResult(found, complete, visited, match_count)
