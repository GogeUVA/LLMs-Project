export type GoalSurvey = {
  age: number;
  sex: "male" | "female";
  height_inches: number;
  weight_lbs: number;
  activity: "sedentary" | "light" | "moderate" | "active";
  goal: "maintain" | "lose" | "gain";
  pregnant_or_breastfeeding?: boolean | null;
};
export type MacroPercentages = { protein: number; carbs: number; fat: number };
export type Micronutrients = {
  calcium_mg: number;
  iron_mg: number;
  potassium_mg: number;
  vitamin_d_mcg: number;
};
export type DailyTargets = Micronutrients & {
  calories_kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
};
export type NutritionGoals = {
  mode: "estimate" | "custom";
  survey: GoalSurvey | null;
  macro_percentages: MacroPercentages;
  targets: DailyTargets;
  method: string;
  calorie_floor_applied: boolean;
};

export const defaultRatios: MacroPercentages = {
  protein: 20,
  carbs: 50,
  fat: 30,
};
export const microFields = [
  ["calcium_mg", "Calcium (mg)"],
  ["iron_mg", "Iron (mg)"],
  ["potassium_mg", "Potassium (mg)"],
  ["vitamin_d_mcg", "Vitamin D (mcg)"],
] as const;

export function macroGrams(calories: number, ratios: MacroPercentages) {
  const grams = (percentage: number, factor: number) =>
    Math.round(((calories * percentage) / 100 / factor) * 10) / 10;
  return {
    protein_g: grams(ratios.protein, 4),
    carbs_g: grams(ratios.carbs, 4),
    fat_g: grams(ratios.fat, 9),
  };
}

export function goalError(plan: NutritionGoals): string {
  const ratios = Object.values(plan.macro_percentages);
  if (
    !ratios.every(
      (number) => Number.isFinite(number) && number >= 0 && number <= 100,
    ) ||
    Math.abs(ratios.reduce((sum, number) => sum + number, 0) - 100) > 0.000001
  )
    return "Macro percentages must total 100.";
  if (
    !Number.isInteger(plan.targets.calories_kcal) ||
    plan.targets.calories_kcal < 1200 ||
    plan.targets.calories_kcal > 10000
  )
    return "Enter a daily calorie target between 1,200 and 10,000.";
  if (
    !microFields.every(
      ([key]) => Number.isFinite(plan.targets[key]) && plan.targets[key] > 0,
    )
  ) {
    return "Enter a positive target for each micronutrient.";
  }
  const expected = macroGrams(
    plan.targets.calories_kcal,
    plan.macro_percentages,
  );
  if (
    !Object.entries(expected).every(
      ([key, number]) =>
        Number.isFinite(number) &&
        Math.abs(plan.targets[key as keyof DailyTargets] - number) < 0.051,
    )
  )
    return "Recalculate your macro targets.";
  return "";
}

export function parseNutritionGoals(
  value: unknown,
): NutritionGoals | undefined {
  if (!value || typeof value !== "object") return undefined;
  const plan = value as NutritionGoals;
  if (
    !["estimate", "custom"].includes(plan.mode) ||
    !plan.macro_percentages ||
    !plan.targets ||
    typeof plan.method !== "string" ||
    typeof plan.calorie_floor_applied !== "boolean" ||
    !["protein", "carbs", "fat"].every(
      (key) =>
        typeof plan.macro_percentages[key as keyof MacroPercentages] ===
        "number",
    ) ||
    ![
      "calories_kcal",
      "protein_g",
      "carbs_g",
      "fat_g",
      ...microFields.map(([key]) => key),
    ].every(
      (key) => typeof plan.targets[key as keyof DailyTargets] === "number",
    )
  )
    return undefined;
  if (plan.mode === "estimate") {
    const survey = plan.survey;
    if (
      !survey ||
      !Number.isInteger(survey.age) ||
      survey.age < 18 ||
      survey.age > 100 ||
      !["male", "female"].includes(survey.sex) ||
      !Number.isFinite(survey.height_inches) ||
      survey.height_inches < 36 ||
      survey.height_inches > 96 ||
      !Number.isFinite(survey.weight_lbs) ||
      survey.weight_lbs < 55 ||
      survey.weight_lbs > 1000 ||
      !["sedentary", "light", "moderate", "active"].includes(survey.activity) ||
      !["maintain", "lose", "gain"].includes(survey.goal) ||
      (survey.pregnant_or_breastfeeding !== undefined &&
        survey.pregnant_or_breastfeeding !== null &&
        survey.pregnant_or_breastfeeding !== false)
    )
      return undefined;
  } else if (plan.survey !== null) return undefined;
  return goalError(plan) ? undefined : plan;
}
