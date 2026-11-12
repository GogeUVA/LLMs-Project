"""Deterministic daily calorie and nutrient targets for the profile survey."""

from decimal import ROUND_HALF_UP, Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator

router = APIRouter(prefix="/api/nutrition/goals")
PositiveNumber = Annotated[float, Field(gt=0, allow_inf_nan=False)]
Percentage = Annotated[float, Field(ge=0, le=100, allow_inf_nan=False)]


class GoalModel(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")


class Survey(GoalModel):
    age: Annotated[int, Field(ge=18, le=100)]
    sex: Literal["male", "female"]
    height_inches: Annotated[float, Field(ge=36, le=96, allow_inf_nan=False)]
    weight_lbs: Annotated[float, Field(ge=55, le=1000, allow_inf_nan=False)]
    activity: Literal["sedentary", "light", "moderate", "active"]
    goal: Literal["maintain", "lose", "gain"]
    pregnant_or_breastfeeding: bool | None = None

    @model_validator(mode="after")
    def check_eligibility(self):
        if self.pregnant_or_breastfeeding:
            raise ValueError("Use custom targets for pregnancy or breastfeeding.")
        bmi = self.weight_lbs * 0.45359237 / (self.height_inches * 0.0254) ** 2
        if self.goal == "lose" and bmi < 18.5:
            raise ValueError("Weight-loss estimates require a BMI of at least 18.5.")
        return self


class MacroPercentages(GoalModel):
    protein: Percentage = 20
    carbs: Percentage = 50
    fat: Percentage = 30

    @model_validator(mode="after")
    def total_one_hundred(self):
        if abs(self.protein + self.carbs + self.fat - 100) > 0.000001:
            raise ValueError("Macro percentages must total 100.")
        return self


class Micronutrients(GoalModel):
    calcium_mg: PositiveNumber
    iron_mg: PositiveNumber
    potassium_mg: PositiveNumber
    vitamin_d_mcg: PositiveNumber


class GoalRequest(GoalModel):
    mode: Literal["estimate", "custom"]
    survey: Survey | None = None
    calories_kcal: Annotated[int, Field(ge=1200, le=10000)] | None = None
    macro_percentages: MacroPercentages = Field(default_factory=MacroPercentages)
    micronutrients: Micronutrients | None = None

    @model_validator(mode="after")
    def require_inputs_for_mode(self):
        if self.mode == "estimate":
            if self.survey is None or self.calories_kcal is not None:
                raise ValueError(
                    "An estimate requires a survey and no calorie override."
                )
        elif (
            self.survey is not None
            or self.calories_kcal is None
            or self.micronutrients is None
        ):
            raise ValueError(
                "Custom targets require calories and micronutrients without a survey."
            )
        return self


class DailyTargets(Micronutrients):
    calories_kcal: int
    protein_g: float
    carbs_g: float
    fat_g: float


class NutritionGoals(GoalModel):
    mode: Literal["estimate", "custom"]
    survey: Survey | None
    macro_percentages: MacroPercentages
    targets: DailyTargets
    method: str
    calorie_floor_applied: bool


def rounded(value: float, places: int = 0) -> float:
    return float(
        Decimal(str(value)).quantize(Decimal(10) ** -places, rounding=ROUND_HALF_UP)
    )


def reference_micronutrients(survey: Survey) -> Micronutrients:
    male = survey.sex == "male"
    calcium = 1000
    if survey.age == 18:
        calcium = 1300
    elif survey.age >= 71 or (not male and survey.age >= 51):
        calcium = 1200

    iron = 8 if male or survey.age >= 51 else 18
    potassium = 3400 if male else 2600
    if survey.age == 18:
        iron = 11 if male else 15
        potassium = 3000 if male else 2300

    return Micronutrients(
        calcium_mg=calcium,
        iron_mg=iron,
        potassium_mg=potassium,
        vitamin_d_mcg=20 if survey.age >= 71 else 15,
    )


def calculate_goals(request: GoalRequest) -> NutritionGoals:
    floor_applied = False
    if request.mode == "estimate":
        survey = request.survey
        assert survey is not None
        resting = (
            10 * rounded(survey.weight_lbs * 0.45359237, 6)
            + 6.25 * survey.height_inches * 2.54
            - 5 * survey.age
            + (5 if survey.sex == "male" else -161)
        )
        activity_factor = {
            "sedentary": 1.2,
            "light": 1.375,
            "moderate": 1.55,
            "active": 1.725,
        }
        adjustment = {"maintain": 0, "lose": -250, "gain": 250}
        estimate = resting * activity_factor[survey.activity] + adjustment[survey.goal]
        floor = 1500 if survey.sex == "male" else 1200
        floor_applied = estimate < floor
        calories = int(rounded(max(floor, estimate)))
        if calories > 10000:
            raise HTTPException(
                422, "This estimate exceeds the supported calorie range."
            )
        micro = request.micronutrients or reference_micronutrients(survey)
        method = "Mifflin-St Jeor"
    else:
        assert request.calories_kcal is not None and request.micronutrients is not None
        calories = request.calories_kcal
        micro = request.micronutrients
        method = "Custom targets"

    ratios = request.macro_percentages
    return NutritionGoals(
        mode=request.mode,
        survey=request.survey,
        macro_percentages=ratios,
        targets=DailyTargets(
            calories_kcal=calories,
            protein_g=rounded(calories * ratios.protein / 100 / 4, 1),
            carbs_g=rounded(calories * ratios.carbs / 100 / 4, 1),
            fat_g=rounded(calories * ratios.fat / 100 / 9, 1),
            **micro.model_dump(),
        ),
        method=method,
        calorie_floor_applied=floor_applied,
    )


@router.post("/calculate", response_model=NutritionGoals)
def calculate_daily_goals(request: GoalRequest) -> NutritionGoals:
    return calculate_goals(request)
