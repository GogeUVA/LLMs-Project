"""Evaluate deterministic discovery against an isolated imported PostgreSQL database.

Run from the repository root with PYTHONPATH=backend. No production users or model
calls are involved. The database must supply the test auth.uid() fixture.
"""

import argparse
import asyncio
import json
import subprocess
import time
from unittest.mock import AsyncMock

from app.meal_discovery import discover
from app.menu_store import MenuStore


class LocalStore(MenuStore):
    def __init__(self, database):
        super().__init__("local-benchmark", "unused", "unused")
        self.database = database

    async def _rpc(self, name, payload):
        # Function identifiers are closed over by this script. JSON is quoted as a
        # SQL literal, never treated as SQL. This adapter is only a local benchmark.
        if name == "search_menu":
            arguments = (
                "'" + json.dumps(payload["p_query"]).replace("'", "''") + "'::jsonb,24"
            )
        elif name == "menu_build_data":
            arguments = ""
        else:
            raise ValueError("Unsupported benchmark function.")
        command = (
            "set role authenticated; select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false); select public."
            + name
            + "("
            + arguments
            + ");"
        )
        result = await asyncio.to_thread(
            subprocess.run,
            [
                "psql",
                self.database,
                "-X",
                "-qAt",
                "-v",
                "ON_ERROR_STOP=1",
                "-c",
                command,
            ],
            capture_output=True,
            text=True,
            check=True,
        )
        return json.loads(result.stdout.splitlines()[-1])

    async def context(self):
        return {
            "dietary": {},
            "remaining": {},
            "locations": [
                {"name": "The Halal Shack", "aliases": ["halal shack"]},
                {"name": "Blenz Bowls", "aliases": ["blenz"]},
            ],
        }


CASES = [
    ("Hi", "needs_clarification"),
    ("Find a vegetarian meal on Grounds.", "recommended"),
    ("Find me a vegan meal.", "recommended"),
    ("Where can I get a vegetarian lunch?", "recommended"),
    (
        "Find a vegetarian meal with at least 25 grams of protein.",
        "recommended",
    ),
    (
        "Find a meal under 600 calories with at least 35 grams of protein.",
        "recommended",
    ),
    ("Find the highest-protein meal at The Halal Shack.", "recommended"),
    ("Find a high-protein meal without meat.", "recommended"),
    ("Recommend a meal from any location.", "recommended"),
    ("Find a meal over 50000 calories.", "needs_clarification"),
    ("Find a meal at The Halal Shak with at least 30 grams of protein.", "recommended"),
    ("Find a vegan meal at The Halal Shack.", "needs_clarification"),
    ("Find a meal under $10 on Grounds.", "needs_clarification"),
    ("Find a meal open at noon.", "needs_clarification"),
    ("???", "needs_clarification"),
    ("Find a meal at The Halal Shack under 700 calories.", "recommended"),
    (
        "Find a meal at The Halal Shack over 200 grams of protein.",
        "needs_clarification",
    ),
    (
        "Find a meal with at most 600 calories and at least 25 grams of protein.",
        "recommended",
    ),
    ("Show me three meal options on Grounds.", "recommended"),
    ("Find a vegetarian meal at Blenz.", "recommended"),
    ("Find a vegan meal under 100 calories.", "needs_clarification"),
    ("Find a meal over 900 calories and under 600 calories.", "needs_clarification"),
    ("Find a meal at No Such Restaurant.", "needs_clarification"),
    ("Find a meal with no more than 500 calories.", "recommended"),
    ("Find a meal with more than 1000 grams of protein.", "needs_clarification"),
]


async def run(database):
    store = LocalStore(database)
    rows = []
    for text, expected in CASES:
        interpreter = AsyncMock(
            side_effect=ValueError("No live model in deterministic evaluation.")
        )
        started = time.perf_counter()
        reply = await discover(text=text, store=store, interpreter=interpreter)
        initial_status = reply["status"]
        turns = 1
        if expected == "recommended" and reply.get("choices"):
            reply = await discover(
                text="No preference",
                store=store,
                interpreter=interpreter,
                state=reply["state"],
            )
            turns += 1
        rows.append(
            {
                "prompt": text,
                "initial_status": initial_status,
                "turns": turns,
                "expected": expected,
                "actual": reply["status"],
                "passed": reply["status"] == expected,
                "milliseconds": round((time.perf_counter() - started) * 1000, 2),
                "llm_calls": interpreter.await_count,
                "meal_id": reply.get("meal", {}).get("id"),
            }
        )
    return {
        "environment": "Isolated PostgreSQL; CLI connection startup included; no live auth/model/network. Status expectations are independent of candidate ordering. Nutrition/constraint correctness is asserted separately by SQL and unit contracts.",
        "cases": rows,
        "passed": sum(row["passed"] for row in rows),
        "total": len(rows),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    report = asyncio.run(run(args.database))
    with open(args.output, "w") as destination:
        json.dump(report, destination, indent=2)
        destination.write("\n")
    print(json.dumps({"passed": report["passed"], "total": report["total"]}))
