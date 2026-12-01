import { nutrientFields, type Nutrients } from "./diaryNutrition";

export type FoodMatch = {
  fdc_id: number;
  name: string;
  brand: string | null;
  data_type: string;
};
export type FoodPortion = { id: string; label: string; nutrients: Nutrients };
export type FoodDetail = {
  fdc_id: number;
  name: string;
  brand: string | null;
  source_url: string;
  portions: FoodPortion[];
};
const text = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= 500;
const identity = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;
function hasName(row: { fdc_id: unknown; name: unknown; brand: unknown }) {
  return (
    identity(row.fdc_id) &&
    text(row.name) &&
    (row.brand === null || text(row.brand))
  );
}
export function parseFoodMatches(value: unknown): {
  foods: FoodMatch[];
  page: number;
  has_more: boolean;
} {
  if (!value || typeof value !== "object")
    throw new Error("Invalid search results");
  const data = value as { foods: FoodMatch[]; page: number; has_more: boolean };
  if (
    !Array.isArray(data.foods) ||
    data.foods.length > 20 ||
    !identity(data.page) ||
    typeof data.has_more !== "boolean" ||
    !data.foods.every(
      (row) =>
        row &&
        hasName(row) &&
        ["Foundation", "SR Legacy", "Survey (FNDDS)", "Branded"].includes(
          row.data_type,
        ),
    )
  )
    throw new Error("Invalid search results");
  return data;
}
export function parseFoodDetail(
  value: unknown,
  expectedId: number,
): FoodDetail {
  if (!value || typeof value !== "object")
    throw new Error("Invalid food details");
  const data = value as FoodDetail;
  if (
    !hasName(data) ||
    data.fdc_id !== expectedId ||
    !Array.isArray(data.portions) ||
    !data.portions.length ||
    data.portions.length > 52 ||
    !data.portions.every(
      (portion) =>
        portion &&
        text(portion.id) &&
        text(portion.label) &&
        portion.nutrients &&
        nutrientFields.every(([key]) => {
          const number = portion.nutrients[key];
          return (
            number === null ||
            (typeof number === "number" &&
              Number.isFinite(number) &&
              number >= 0 &&
              number <= 1e9)
          );
        }),
    ) ||
    new Set(data.portions.map((p) => p.id)).size !== data.portions.length
  )
    throw new Error("Invalid food details");
  return {
    ...data,
    source_url: `https://fdc.nal.usda.gov/food-details/${data.fdc_id}/nutrients`,
  };
}
