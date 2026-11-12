import { describe, expect, it } from "vitest";
import {
  parseDiaryEntry,
  summarizeDay,
  validatePortion,
} from "./diaryNutrition";

const nutrients = {
  calories_kcal: 400,
  protein_g: 30,
  carbs_g: 40,
  fat_g: 12,
  calcium_mg: 100,
  iron_mg: 2,
  potassium_mg: 300,
  vitamin_d_mcg: null,
};
const entry = {
  id: "f412d29f-15e4-4d02-97a8-156b31450273",
  day: "2026-11-11",
  meal: "lunch",
  servings: 1,
  version: 1,
  food: {
    source: "campus",
    sourceId: "synthetic-meal",
    name: "Fixture bowl",
    serving: "1 bowl",
    nutrients,
  },
};
const targets = {
  calories_kcal: 2000,
  protein_g: 100,
  carbs_g: 250,
  fat_g: 66.7,
  calcium_mg: 1000,
  iron_mg: 8,
  potassium_mg: 3400,
  vitamin_d_mcg: 15,
};

describe("issue #26 diary nutrition calculations", () => {
  it("scales every known nutrient by a fractional consumed portion", () => {
    const result = summarizeDay([{ ...entry, servings: 0.5 }], targets);
    expect(result.calories_kcal).toEqual({
      consumed: 200,
      remaining: 1800,
      complete: true,
    });
    expect(result.protein_g).toEqual({
      consumed: 15,
      remaining: 85,
      complete: true,
    });
    expect(result.calcium_mg.consumed).toBe(50);
    expect(result.iron_mg.consumed).toBe(1);
    expect(result.potassium_mg.consumed).toBe(150);
  });
  it("totals separate logged servings of the same food without deduplicating consumption", () => {
    const result = summarizeDay(
      [
        entry,
        {
          ...entry,
          id: "a5f9bbbe-a777-4620-99bd-0279c53b576a",
          servings: 0.25,
        },
      ],
      targets,
    );
    expect(result.calories_kcal.consumed).toBe(500);
    expect(result.protein_g.consumed).toBe(37.5);
  });
  it("keeps absent micronutrients unknown instead of treating them as zero", () => {
    expect(summarizeDay([entry], targets).vitamin_d_mcg).toEqual({
      consumed: null,
      remaining: null,
      complete: false,
    });
  });
  it("retains known subtotals while marking partial nutrition incomplete", () => {
    const unknown = {
      ...entry,
      food: { ...entry.food, nutrients: { ...nutrients, protein_g: null } },
    };
    expect(summarizeDay([entry, unknown], targets).protein_g).toEqual({
      consumed: 30,
      remaining: null,
      complete: false,
    });
  });
  it("shows over-goal amounts without clamping away the difference", () => {
    expect(
      summarizeDay([{ ...entry, servings: 6 }], targets).calories_kcal
        .remaining,
    ).toBe(-400);
  });
  it("starts an empty day at zero and does not invent a goal", () => {
    expect(summarizeDay([], null).calories_kcal).toEqual({
      consumed: 0,
      remaining: null,
      complete: true,
    });
  });
  it("does not mutate stored nutrient snapshots while scaling portions", () => {
    const copy = structuredClone(entry);
    summarizeDay([{ ...entry, servings: 0.5 }], targets);
    expect(entry).toEqual(copy);
  });
  it.each([0, -1, NaN, Infinity, 1001])(
    "rejects invalid portion %s",
    (value) => {
      expect(validatePortion(value)).toBe(false);
    },
  );
  it.each([0.1, 0.5, 1, 2.75, 1000])(
    "accepts positive finite portion %s",
    (value) => {
      expect(validatePortion(value)).toBe(true);
    },
  );
});

describe("issue #26 stored diary boundary", () => {
  it("accepts a source-backed food snapshot with unknown nutrition", () => {
    expect(parseDiaryEntry(entry)).toEqual(entry);
  });
  it.each([
    { day: "2026-02-30" },
    { day: "2026-11-11T23:00:00Z" },
    { meal: "anything" },
    { servings: 0 },
    { servings: -0.5 },
    { version: 0 },
    { version: 1.5 },
    { id: "" },
    { food: { ...entry.food, name: " " } },
    { food: { ...entry.food, nutrients: { ...nutrients, calories_kcal: -1 } } },
    { food: { ...entry.food, nutrients: { ...nutrients, protein_g: "30" } } },
    { food: { ...entry.food, nutrients: { ...nutrients, iron_mg: Infinity } } },
  ])("rejects a malformed remote record: %j", (change) => {
    expect(parseDiaryEntry({ ...entry, ...change })).toBeUndefined();
  });
  it("accepts leap day without UTC conversion changing the diary date", () => {
    expect(parseDiaryEntry({ ...entry, day: "2028-02-29" })?.day).toBe(
      "2028-02-29",
    );
  });
});
