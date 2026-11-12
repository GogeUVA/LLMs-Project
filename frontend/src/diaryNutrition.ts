import type { DailyTargets } from "./nutritionGoals";

export const nutrientFields = [
  ["calories_kcal", "Calories", "kcal"],
  ["protein_g", "Protein", "g"],
  ["carbs_g", "Carbs", "g"],
  ["fat_g", "Fat", "g"],
  ["calcium_mg", "Calcium", "mg"],
  ["iron_mg", "Iron", "mg"],
  ["potassium_mg", "Potassium", "mg"],
  ["vitamin_d_mcg", "Vitamin D", "mcg"],
] as const;
export type Nutrients = { [K in keyof DailyTargets]: number | null };
export type FoodSnapshot = {
  source: string;
  sourceId: string;
  name: string;
  serving: string;
  nutrients: Nutrients;
};
export type DiaryEntry = {
  id: string;
  day: string;
  meal: string;
  servings: number;
  version: number;
  food: FoodSnapshot;
};
export const meals = [
  ["breakfast", "Breakfast"],
  ["lunch", "Lunch"],
  ["dinner", "Dinner"],
  ["snack", "Snacks"],
] as const;
export function validDay(day: unknown): day is string {
  if (
    typeof day !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    day < "1900-01-01" ||
    day > "2200-12-31"
  )
    return false;
  const date = new Date(`${day}T12:00:00Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day
  );
}
export function todayDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
export function validatePortion(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= 1000
  );
}
export function parseDiaryEntry(value: unknown): DiaryEntry | undefined {
  if (!value || typeof value !== "object") return undefined;
  const row = value as DiaryEntry;
  const food = row.food;
  if (
    typeof row.id !== "string" ||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(row.id) ||
    !validDay(row.day) ||
    !meals.some(([key]) => key === row.meal) ||
    !validatePortion(row.servings) ||
    !Number.isSafeInteger(row.version) ||
    row.version < 1 ||
    !food ||
    typeof food !== "object" ||
    !["campus", "usda", "custom"].includes(food.source) ||
    ![food.sourceId, food.name, food.serving].every(
      (text) =>
        typeof text === "string" &&
        text.trim().length > 0 &&
        text.length <= 500,
    ) ||
    !food.nutrients ||
    !nutrientFields.every(
      ([key]) =>
        food.nutrients[key] === null ||
        (typeof food.nutrients[key] === "number" &&
          Number.isFinite(food.nutrients[key]) &&
          food.nutrients[key]! >= 0 &&
          food.nutrients[key]! <= 1e9),
    )
  )
    return undefined;
  return {
    id: row.id,
    day: row.day,
    meal: row.meal,
    servings: row.servings,
    version: row.version,
    food: {
      source: food.source,
      sourceId: food.sourceId,
      name: food.name,
      serving: food.serving,
      nutrients: Object.fromEntries(
        nutrientFields.map(([key]) => [key, food.nutrients[key]]),
      ) as Nutrients,
    },
  };
}
export function summarizeDay(
  values: readonly unknown[],
  targets: DailyTargets | null,
) {
  const entries = values.map(parseDiaryEntry);
  if (entries.some((entry) => !entry)) throw new Error("Invalid diary entry");
  return Object.fromEntries(
    nutrientFields.map(([key]) => {
      let total = 0,
        known = 0;
      for (const entry of entries) {
        const amount = entry!.food.nutrients[key];
        if (amount !== null) {
          total += amount * entry!.servings;
          known++;
        }
      }
      const complete = known === entries.length;
      const consumed =
        known || !entries.length ? Math.round(total * 100) / 100 : null;
      const remaining =
        complete && consumed !== null && targets
          ? Math.round((targets[key] - consumed) * 100) / 100
          : null;
      return [key, { consumed, remaining, complete }];
    }),
  ) as Record<
    keyof DailyTargets,
    { consumed: number | null; remaining: number | null; complete: boolean }
  >;
}
