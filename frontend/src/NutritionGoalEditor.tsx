import { useApiRequest } from "./apiRequest";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  defaultRatios,
  macroGrams,
  microFields,
  parseNutritionGoals,
  type GoalSurvey,
  type MacroPercentages,
  type NutritionGoals,
} from "./nutritionGoals";

type Props = {
  value: NutritionGoals | undefined;
  details: { age: string; height: string; weight: string };
  onChange: (plan: NutritionGoals) => void;
  onCalculated: (plan: NutritionGoals) => void;
  onSurveyChange: () => void;
  onPendingChange: (pending: boolean) => void;
  needsRecalculation: boolean;
};

function emptyCustomPlan(): NutritionGoals {
  return {
    mode: "custom",
    survey: null,
    macro_percentages: { ...defaultRatios },
    targets: {
      calories_kcal: NaN,
      protein_g: NaN,
      carbs_g: NaN,
      fat_g: NaN,
      calcium_mg: NaN,
      iron_mg: NaN,
      potassium_mg: NaN,
      vitamin_d_mcg: NaN,
    },
    method: "Custom targets",
    calorie_floor_applied: false,
  };
}

export default function NutritionGoalEditor({
  value,
  details,
  onChange,
  onCalculated,
  onSurveyChange,
  onPendingChange,
  needsRecalculation,
}: Props) {
  const apiRequest = useApiRequest();
  const [opened, setOpened] = useState(!!value);
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState<"estimate" | "custom">(
    value?.mode ?? "estimate",
  );
  const [sex, setSex] = useState<GoalSurvey["sex"] | "">(
    value?.survey?.sex ?? "",
  );
  const [activity, setActivity] = useState<GoalSurvey["activity"] | "">(
    value?.survey?.activity ?? "",
  );
  const [goal, setGoal] = useState<GoalSurvey["goal"]>(
    value?.survey?.goal ?? "maintain",
  );
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState(0);
  const request = useRef<AbortController | null>(null);
  const ratios = value?.macro_percentages ?? defaultRatios;
  const under18 = !!details.age && Number(details.age) < 18;
  const targets = under18 ? undefined : value?.targets;
  const numericValue = (number: number | undefined) =>
    number !== undefined && Number.isFinite(number) ? number : "";

  const autoBody =
    opened &&
    mode === "estimate" &&
    sex &&
    activity &&
    Number(details.age) >= 18 &&
    details.age &&
    details.height &&
    details.weight &&
    Number.isFinite(Number(details.age)) &&
    Number.isFinite(Number(details.height)) &&
    Number.isFinite(Number(details.weight)) &&
    Math.abs(ratios.protein + ratios.carbs + ratios.fat - 100) < 0.000001
      ? JSON.stringify({
          mode: "estimate",
          survey: {
            age: Number(details.age),
            sex,
            height_inches: Number(details.height),
            weight_lbs: Number(details.weight),
            activity,
            goal,
          },
          macro_percentages: ratios,
        })
      : null;

  const fetchPlan = useCallback(
    async (body: string, controller: AbortController) => {
      setMessage("");
      setPending(true);
      onPendingChange(true);
      try {
        const response = await apiRequest("/api/nutrition/goals/calculate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
          signal: controller.signal,
        });
        if (!response.ok) {
          if (response.status === 422) {
            const error = await response.json();
            const fields: Record<string, string> = {
              age: "Enter a whole-number age between 18 and 100.",
              height_inches: "Enter a height between 36 and 96 inches.",
              weight_lbs: "Enter a weight between 55 and 1,000 lbs.",
              calories_kcal:
                "Enter a daily calorie target between 1,200 and 10,000.",
              macro_percentages: "Macro percentages must total 100.",
            };
            const location = Array.isArray(error?.detail)
              ? error.detail[0]?.loc
              : null;
            const field = Array.isArray(location)
              ? [...location]
                  .reverse()
                  .find(
                    (part) =>
                      typeof part === "string" && Object.hasOwn(fields, part),
                  )
              : undefined;
            if (!controller.signal.aborted)
              setMessage(
                field ? fields[field] : "Couldn’t calculate these targets.",
              );
            return;
          }
          throw new Error("Calculation failed");
        }
        const result = parseNutritionGoals(await response.json());
        if (!result) throw new Error("Invalid targets");
        const submitted = JSON.parse(body);
        if (
          submitted.mode === "estimate" &&
          (result.mode !== "estimate" ||
            !Object.entries(submitted.survey).every(
              ([key, number]) =>
                result.survey?.[key as keyof GoalSurvey] === number,
            ))
        )
          throw new Error("Mismatched survey");
        controller.signal.throwIfAborted();
        onCalculated(result);
      } catch {
        if (!controller.signal.aborted)
          setMessage("Couldn’t calculate your targets. Please try again.");
      } finally {
        if (request.current === controller) {
          request.current = null;
          setPending(false);
          onPendingChange(false);
        }
      }
    },
    [apiRequest, onCalculated, onPendingChange],
  );

  useEffect(() => {
    if (!autoBody) {
      onPendingChange(false);
      return;
    }
    const submitted = JSON.parse(autoBody);
    const matches =
      value?.mode === "estimate" &&
      !needsRecalculation &&
      Object.entries(submitted.survey).every(
        ([key, number]) => value.survey?.[key as keyof GoalSurvey] === number,
      ) &&
      Object.entries(submitted.macro_percentages).every(
        ([key, number]) =>
          value.macro_percentages[key as keyof MacroPercentages] === number,
      );
    if (matches) {
      onPendingChange(false);
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    onPendingChange(true);
    const timer = window.setTimeout(() => {
      void fetchPlan(autoBody, controller);
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      if (request.current === controller) {
        request.current = null;
        setPending(false);
        onPendingChange(false);
      }
    };
  }, [autoBody, fetchPlan, needsRecalculation, onPendingChange, retry, value]);

  useEffect(() => () => request.current?.abort(), []);

  function editRatio(key: keyof MacroPercentages, number: number) {
    if (!value) return;
    const macro_percentages = { ...ratios, [key]: number };
    onChange({
      ...value,
      macro_percentages,
      targets: {
        ...value.targets,
        ...macroGrams(value.targets.calories_kcal, macro_percentages),
      },
    });
    setMessage("");
  }

  function applyCustomTargets() {
    if (!value || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    void fetchPlan(
      JSON.stringify({
        mode: "custom",
        survey: null,
        calories_kcal: value.targets.calories_kcal,
        macro_percentages: ratios,
        micronutrients: Object.fromEntries(
          microFields.map(([key]) => [key, value.targets[key]]),
        ),
      }),
      controller,
    );
  }

  return (
    <section className="nutrition-editor" aria-labelledby="nutrition-heading">
      <h2 id="nutrition-heading">Nutrition goals</h2>
      {!opened ? (
        <button type="button" onClick={() => setOpened(true)}>
          Set nutrition goals
        </button>
      ) : (
        <fieldset
          disabled={pending && mode === "custom"}
          className="nutrition-controls"
        >
          <legend className="request-announcement">
            Set daily nutrition goals
          </legend>
          {editing && !under18 && (
            <div className="nutrition-mode">
              <label>
                <input
                  type="radio"
                  name="nutrition-mode"
                  checked={mode === "estimate"}
                  onChange={() => {
                    setMode("estimate");
                    onSurveyChange();
                  }}
                />
                Get an estimate
              </label>
              <label>
                <input
                  type="radio"
                  name="nutrition-mode"
                  checked={mode === "custom"}
                  onChange={() => {
                    setMode("custom");
                    onCalculated(emptyCustomPlan());
                    setMessage("");
                  }}
                />
                Set custom targets
              </label>
            </div>
          )}
          {mode === "estimate" && (
            <>
              <div className="profile-grid">
                <div className="nutrition-survey-field">
                  <label htmlFor="goal-sex">Sex</label>
                  <select
                    id="goal-sex"
                    value={sex}
                    onChange={(event) => {
                      setSex(event.target.value as typeof sex);
                      onSurveyChange();
                    }}
                  >
                    <option value="">Choose an option</option>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                  </select>
                </div>
                <div className="nutrition-survey-field">
                  <label htmlFor="goal-activity">Activity level</label>
                  <select
                    id="goal-activity"
                    value={activity}
                    onChange={(event) => {
                      setActivity(event.target.value as typeof activity);
                      onSurveyChange();
                    }}
                  >
                    <option value="">Choose an option</option>
                    <option value="sedentary">Mostly seated</option>
                    <option value="light">Lightly active</option>
                    <option value="moderate">Moderately active</option>
                    <option value="active">Very active</option>
                  </select>
                </div>
              </div>
              {!under18 && (
                <>
                  <fieldset className="nutrition-weight-goal">
                    <legend>Your goal</legend>
                    {(["maintain", "lose", "gain"] as const).map((choice) => (
                      <label key={choice}>
                        <input
                          type="radio"
                          name="weight-goal"
                          checked={goal === choice}
                          onChange={() => {
                            setGoal(choice);
                            onSurveyChange();
                          }}
                        />
                        {
                          {
                            maintain: "Maintain weight",
                            lose: "Lose weight",
                            gain: "Gain weight",
                          }[choice]
                        }
                      </label>
                    ))}
                  </fieldset>
                </>
              )}
            </>
          )}
          {value && !editing && !under18 && (
            <section aria-label="Daily nutrition targets" aria-busy={pending}>
              <h3>Daily targets</h3>
              <dl className="nutrition-summary">
                {[
                  ["calories_kcal", "Calories", "kcal"],
                  ["protein_g", "Protein", "g"],
                  ["carbs_g", "Carbs", "g"],
                  ["fat_g", "Fat", "g"],
                  ...microFields.map(([key, label]) => [
                    key,
                    label.split(" (")[0],
                    key === "vitamin_d_mcg" ? "mcg" : "mg",
                  ]),
                ].map(([key, label, unit]) => (
                  <div key={key}>
                    <dt>{label}</dt>
                    <dd>
                      {new Intl.NumberFormat("en-US", {
                        maximumFractionDigits: 1,
                      }).format(
                        value.targets[key as keyof typeof value.targets],
                      )}{" "}
                      {unit}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
          {!under18 && (
            <button
              type="button"
              className="nutrition-edit-action"
              disabled={pending}
              onClick={() => setEditing((current) => !current)}
            >
              {editing ? "Done" : "Edit"}
            </button>
          )}
          {targets && editing && (
            <>
              <h3>Daily targets</h3>
              <label className="nutrition-calories">
                Daily calories
                <input
                  type="number"
                  min="1200"
                  max="10000"
                  step="1"
                  value={numericValue(targets.calories_kcal)}
                  onChange={(event) => {
                    const calories = event.target.valueAsNumber;
                    const updated: NutritionGoals = {
                      ...value!,
                      mode: "custom",
                      survey: null,
                      method: "Custom targets",
                      calorie_floor_applied: false,
                      targets: {
                        ...targets,
                        calories_kcal: calories,
                        ...macroGrams(calories, ratios),
                      },
                    };
                    setMode("custom");
                    onCalculated(updated);
                  }}
                />
              </label>
              <div className="nutrition-macro-grid">
                {(["protein", "carbs", "fat"] as const).map((key) => (
                  <div key={key}>
                    <label>
                      {
                        {
                          protein: "Protein (%)",
                          carbs: "Carbs (%)",
                          fat: "Fat (%)",
                        }[key]
                      }
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="any"
                        value={numericValue(ratios[key])}
                        onChange={(event) =>
                          editRatio(key, event.target.valueAsNumber)
                        }
                      />
                    </label>
                    <label>
                      {
                        {
                          protein: "Protein (g)",
                          carbs: "Carbs (g)",
                          fat: "Fat (g)",
                        }[key]
                      }
                      <input
                        type="number"
                        readOnly
                        value={numericValue(
                          targets[
                            (key + "_g") as "protein_g" | "carbs_g" | "fat_g"
                          ],
                        )}
                      />
                    </label>
                  </div>
                ))}
              </div>
              <h3>Micronutrients</h3>
              <div className="profile-grid">
                {microFields.map(([key, label]) => (
                  <label key={key}>
                    {label}
                    <input
                      type="number"
                      min="0.1"
                      step="any"
                      value={numericValue(targets[key])}
                      onChange={(event) =>
                        onChange({
                          ...value!,
                          targets: {
                            ...targets,
                            [key]: event.target.valueAsNumber,
                          },
                        })
                      }
                    />
                  </label>
                ))}
              </div>
            </>
          )}
          {editing && !under18 && mode === "custom" && (
            <button type="button" onClick={applyCustomTargets}>
              Apply targets
            </button>
          )}
          {message && (
            <button
              type="button"
              onClick={() => {
                if (mode === "estimate") setRetry((current) => current + 1);
                else applyCustomTargets();
              }}
            >
              Retry calculation
            </button>
          )}
          {opened &&
            mode === "estimate" &&
            details.age &&
            Number(details.age) < 18 && (
              <p role="status">Automatic calorie estimates start at age 18.</p>
            )}
          {pending && <p role="status">Calculating targets…</p>}
          {message && <p role="status">{message}</p>}
          {value?.calorie_floor_applied && !under18 && (
            <p className="nutrition-help">
              Your estimate was adjusted to the supported minimum daily calorie
              target.
            </p>
          )}
        </fieldset>
      )}
    </section>
  );
}
