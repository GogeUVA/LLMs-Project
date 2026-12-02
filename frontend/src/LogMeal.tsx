import { useEffect, useRef, useState, type FormEvent } from "react";
import type { MenuItemRecord } from "./components/RecommendationDetails";
import {
  meals,
  nutrientFields,
  todayDate,
  validDay,
  validatePortion,
  type FoodSnapshot,
  type Nutrients,
} from "./diaryNutrition";
import type { DiaryGateway } from "./diaryGateway";

export function snapshotMenuItem(
  meal: MenuItemRecord,
): FoodSnapshot | undefined {
  const serving = meal.serving_size;
  if (
    !serving ||
    !Number.isFinite(serving.amount) ||
    serving.amount <= 0 ||
    !serving.unit.trim()
  )
    return undefined;
  const nutrients = Object.fromEntries(
    nutrientFields.map(([key]) => {
      const sourceKey =
        key === "carbs_g"
          ? "total_carbohydrate_g"
          : key === "fat_g"
            ? "total_fat_g"
            : key;
      const value = meal.nutrition?.[sourceKey];
      return [
        key,
        typeof value === "number" && Number.isFinite(value) && value >= 0
          ? value
          : null,
      ];
    }),
  ) as Nutrients;
  return {
    source: "campus",
    sourceId: meal.id,
    name: meal.name,
    serving: meal.serving_description || `${serving.amount} ${serving.unit}`,
    nutrients,
  };
}
export default function LogMeal({
  meal,
  gateway,
  onClose,
}: {
  meal: MenuItemRecord;
  gateway: DiaryGateway;
  onClose: () => void;
}) {
  const [day, setDay] = useState(todayDate());
  const [group, setGroup] = useState("lunch");
  const [portion, setPortion] = useState("1");
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [message, setMessage] = useState("");
  const [id, setId] = useState(() => crypto.randomUUID());
  const dialog = useRef<HTMLDialogElement>(null),
    busy = useRef(false),
    mounted = useRef(true);
  useEffect(() => {
    const element = dialog.current;
    const previous = document.activeElement as HTMLElement | null;
    mounted.current = true;
    if (element?.showModal) element.showModal();
    else element?.setAttribute("open", "");
    return () => {
      mounted.current = false;
      element?.close?.();
      previous?.focus();
    };
  }, []);
  function edited(change: () => void) {
    change();
    setId(crypto.randomUUID());
    setMessage("");
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    const food = snapshotMenuItem(meal);
    if (
      busy.current ||
      saved ||
      !food ||
      !validDay(day) ||
      !validatePortion(Number(portion))
    )
      return;
    busy.current = true;
    setPending(true);
    setMessage("");
    try {
      await gateway.logFood({
        id,
        day,
        meal: group,
        servings: Number(portion),
        food,
      });
      if (mounted.current) setSaved(true);
    } catch (error) {
      if (mounted.current) {
        if (
          error &&
          typeof error === "object" &&
          "code" in error &&
          error.code === "DIARY_DUPLICATE"
        )
          setMessage(
            "This meal may already be logged. Check your diary before retrying.",
          );
        else setMessage("Couldn’t log this meal. Please try again.");
      }
    } finally {
      busy.current = false;
      if (mounted.current) setPending(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="diary-dialog"
      aria-labelledby="log-meal-title"
      onCancel={(event) => {
        if (pending) event.preventDefault();
        else onClose();
      }}
    >
      <h2 id="log-meal-title">Log meal</h2>
      <p>{meal.name}</p>
      {saved ? (
        <>
          <p role="status">Meal logged.</p>
          <div className="diary-actions">
            <a href="#nutrition" onClick={onClose}>
              View diary
            </a>
            <button onClick={onClose}>Done</button>
          </div>
        </>
      ) : (
        <form onSubmit={submit}>
          <fieldset disabled={pending} className="diary-log-fields">
            <label>
              Log date
              <input
                type="date"
                required
                value={day}
                onChange={(event) => edited(() => setDay(event.target.value))}
              />
            </label>
            <label>
              Meal
              <select
                value={group}
                onChange={(event) => edited(() => setGroup(event.target.value))}
              >
                {meals.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Servings
              <input
                type="number"
                min="0.001"
                max="1000"
                step="any"
                required
                value={portion}
                onChange={(event) =>
                  edited(() => setPortion(event.target.value))
                }
              />
            </label>
            <p className="diary-muted">
              Per serving:{" "}
              {snapshotMenuItem(meal)?.serving ??
                "Serving information unavailable"}
            </p>
            <p role="status">{message}</p>
            <div className="diary-actions">
              <button disabled={!snapshotMenuItem(meal)} type="submit">
                Log meal
              </button>
              <button className="secondary" type="button" onClick={onClose}>
                Cancel
              </button>
            </div>
          </fieldset>
        </form>
      )}
    </dialog>
  );
}
