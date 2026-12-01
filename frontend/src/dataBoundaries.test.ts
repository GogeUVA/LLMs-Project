import { afterEach, describe, expect, it, vi } from "vitest";
import { parseFoodDetail, parseFoodMatches } from "./foodCatalog";
import {
  goalError,
  macroGrams,
  parseNutritionGoals,
  type NutritionGoals,
} from "./nutritionGoals";
import { emptyProfile, loadProfile, storageKey } from "./profileStorage";
import { loadMealSelections, selectionStorageKey } from "./selectionStorage";

const plan: NutritionGoals = {
  mode: "custom",
  survey: null,
  macro_percentages: { protein: 20, carbs: 50, fat: 30 },
  targets: {
    calories_kcal: 2000,
    protein_g: 100,
    carbs_g: 250,
    fat_g: 66.7,
    calcium_mg: 1000,
    iron_mg: 8,
    potassium_mg: 3400,
    vitamin_d_mcg: 15,
  },
  method: "Custom targets",
  calorie_floor_applied: false,
};
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});
describe("issue #37 persisted and remote data boundaries", () => {
  it("rejects non-object and invalid food search/detail payloads", () => {
    for (const input of [
      null,
      42,
      [],
      {},
      { foods: [{}], page: 1, has_more: false },
    ])
      expect(() => parseFoodMatches(input)).toThrow("Invalid search results");
    for (const input of [
      null,
      42,
      {},
      { fdc_id: 1, name: "Fixture", brand: null, portions: [] },
    ])
      expect(() => parseFoodDetail(input, 1)).toThrow("Invalid food details");
  });
  it("validates calories, micro targets, macros and saved survey mode", () => {
    expect(
      goalError({
        ...plan,
        macro_percentages: { protein: 1, carbs: 1, fat: 1 },
      }),
    ).toBe("Macro percentages must total 100.");
    expect(
      goalError({ ...plan, targets: { ...plan.targets, calories_kcal: 100 } }),
    ).toContain("1,200");
    expect(
      goalError({ ...plan, targets: { ...plan.targets, iron_mg: 0 } }),
    ).toBe("Enter a positive target for each micronutrient.");
    expect(
      goalError({ ...plan, targets: { ...plan.targets, protein_g: 1 } }),
    ).toBe("Recalculate your macro targets.");
    expect(
      parseNutritionGoals({ ...plan, survey: { age: 21 } }),
    ).toBeUndefined();
    expect(
      parseNutritionGoals({
        ...plan,
        targets: { ...plan.targets, calcium_mg: -1 },
      }),
    ).toBeUndefined();
    expect(
      parseNutritionGoals({ ...plan, mode: "estimate", survey: { age: 17 } }),
    ).toBeUndefined();
    expect(macroGrams(2000, plan.macro_percentages)).toEqual({
      protein_g: 100,
      carbs_g: 250,
      fat_g: 66.7,
    });
  });
  it("recovers from corrupt, malformed and inaccessible browser profiles", () => {
    for (const input of ["invalid", "null", "{}"]) {
      localStorage.setItem(storageKey, input);
      expect(loadProfile()).toEqual(emptyProfile);
    }
    localStorage.setItem(
      storageKey,
      JSON.stringify({ ...emptyProfile, height: "unknown", weight: "" }),
    );
    expect(loadProfile()).toMatchObject({ height: "", weight: "" });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("unavailable");
    });
    expect(loadProfile()).toEqual(emptyProfile);
  });
  it("ignores corrupt selection records without crashing", () => {
    localStorage.setItem(selectionStorageKey, "broken");
    expect(loadMealSelections()).toEqual([]);
    localStorage.setItem(
      selectionStorageKey,
      JSON.stringify([
        null,
        1,
        {},
        {
          mealId: "meal",
          sessionId: "session",
          selectedAt: "today",
          outcome: "selected",
        },
      ]),
    );
    expect(loadMealSelections()).toHaveLength(1);
  });
});
