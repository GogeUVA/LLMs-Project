import FoodSearch from "./FoodSearch";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  meals,
  nutrientFields,
  parseDiaryEntry,
  summarizeDay,
  todayDate,
  validDay,
  validatePortion,
  type DiaryEntry,
} from "./diaryNutrition";
import type { NutritionGoals } from "./nutritionGoals";
import type { DiaryGateway } from "./diaryGateway";

const format = (amount: number | null) =>
  amount === null
    ? "—"
    : new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(
        amount,
      );
function isConflict(error: unknown) {
  return (
    !!error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "DIARY_CONFLICT"
  );
}
function PortionEditor({
  entry,
  pending,
  message,
  onSave,
  onClose,
  onReload,
}: {
  entry: DiaryEntry;
  pending: boolean;
  message: string;
  onSave: (portion: number) => void;
  onClose: () => void;
  onReload: () => void;
}) {
  const [portion, setPortion] = useState(String(entry.servings));
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    const previous = document.activeElement as HTMLElement | null;
    if (element?.showModal) element.showModal();
    else element?.setAttribute("open", "");
    return () => {
      element?.close?.();
      previous?.focus();
    };
  }, []);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (validatePortion(Number(portion))) onSave(Number(portion));
  }
  return (
    <dialog
      ref={dialog}
      className="diary-dialog"
      aria-labelledby="portion-title"
      onCancel={(event) => {
        if (pending) event.preventDefault();
        else onClose();
      }}
    >
      <form onSubmit={submit}>
        <h2 id="portion-title">Edit portion</h2>
        <p>{entry.food.name}</p>
        <p className="diary-muted">Per serving: {entry.food.serving}</p>
        <label>
          Servings
          <input
            autoFocus
            type="number"
            min="0.001"
            max="1000"
            step="any"
            required
            value={portion}
            onChange={(event) => setPortion(event.target.value)}
          />
        </label>
        <p role="status">{message}</p>
        <div className="diary-actions">
          {message.includes("another device") && (
            <button type="button" onClick={onReload}>
              Reload diary
            </button>
          )}
          <button type="submit" disabled={pending}>
            Save portion
          </button>
          <button
            className="secondary"
            type="button"
            disabled={pending}
            onClick={onClose}
          >
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}
function DiaryDay({
  day,
  gateway,
  goals,
  onEditGoals,
  onChangeDay,
}: {
  day: string;
  gateway: DiaryGateway | undefined;
  goals: NutritionGoals | null;
  onEditGoals: () => void;
  onChangeDay: (day: string) => void;
}) {
  const [addingMeal, setAddingMeal] = useState<string | null>(null);
  const [entries, setEntries] = useState<DiaryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<DiaryEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    (gateway ? gateway.loadDay(day) : Promise.reject())
      .then((values) => {
        const rows = values.map(parseDiaryEntry);
        if (rows.some((row) => !row || row.day !== day))
          throw new Error("Invalid diary");
        if (active) {
          setEntries(rows as DiaryEntry[]);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setLoadError(true);
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [day, gateway, reload]);
  async function change(entry: DiaryEntry, portion?: number) {
    if (!gateway || lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      if (portion === undefined) {
        await gateway.removeEntry(entry.id, entry.version);
        if (mounted.current)
          setEntries((current) => current.filter((row) => row.id !== entry.id));
      } else {
        const result = parseDiaryEntry(
          await gateway.updatePortion(entry.id, portion, entry.version),
        );
        if (!result || result.id !== entry.id || result.day !== day)
          throw new Error("Invalid diary");
        if (mounted.current) {
          setEntries((current) =>
            current.map((row) => (row.id === result.id ? result : row)),
          );
          setEditing(null);
        }
      }
      if (mounted.current)
        setMessage(portion === undefined ? "Food removed." : "Portion saved.");
    } catch (error) {
      if (mounted.current)
        setMessage(
          isConflict(error)
            ? "This entry changed on another device. Reload your diary before editing."
            : portion === undefined
              ? "Couldn’t remove this food. Please try again."
              : "Couldn’t save this portion. Please try again.",
        );
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  if (loading)
    return (
      <p role="status" className="diary-feedback">
        Loading diary…
      </p>
    );
  if (loadError)
    return (
      <div className="diary-feedback">
        <p role="status">Couldn’t load your diary.</p>
        <button
          onClick={() => {
            setLoading(true);
            setLoadError(false);
            setReload((value) => value + 1);
          }}
        >
          Retry diary
        </button>
      </div>
    );
  const totals = summarizeDay(entries, goals?.targets ?? null);
  return (
    <>
      <div className="diary-section-heading">
        <h2>Daily nutrition</h2>
        <button className="secondary" onClick={onEditGoals}>
          {goals ? "Edit goals" : "Set goals"}
        </button>
      </div>
      <div className="diary-overview">
        {nutrientFields.slice(0, 4).map(([key, label, unit]) => {
          const value = totals[key],
            target = goals?.targets[key];
          return (
            <section
              className={
                key === "calories_kcal" ? "diary-calories" : "diary-macro"
              }
              aria-label={label}
              key={key}
            >
              <h3>
                {label}
                <span>{unit}</span>
              </h3>
              <dl className="diary-totals">
                <div>
                  <dt>Consumed</dt>
                  <dd>{format(value.consumed)}</dd>
                </div>
                <div>
                  <dt>Goal</dt>
                  <dd>{format(target ?? null)}</dd>
                </div>
                <div>
                  <dt>
                    {value.remaining !== null && value.remaining < 0
                      ? "Over goal"
                      : "Remaining"}
                  </dt>
                  <dd>
                    {format(
                      value.remaining === null
                        ? null
                        : Math.abs(value.remaining),
                    )}
                  </dd>
                </div>
              </dl>
              {target && value.complete && (
                <progress
                  aria-label={`${label} progress`}
                  max={target}
                  value={Math.min(target, value.consumed ?? 0)}
                />
              )}
              {!value.complete && (
                <p className="diary-muted">
                  Some nutrition values are unavailable.
                </p>
              )}
            </section>
          );
        })}
      </div>
      <div className="diary-layout">
        <section className="diary-meals" aria-label="Food diary">
          {meals.map(([key, label]) => {
            const rows = entries.filter((entry) => entry.meal === key);
            return (
              <section className="diary-meal" key={key}>
                <div className="diary-meal-heading">
                  <h2>{label}</h2>
                  <button
                    className="diary-add-food"
                    aria-label={`Add food to ${label}`}
                    disabled={!gateway || busy}
                    onClick={() => setAddingMeal(key)}
                  >
                    <span aria-hidden="true">+</span> Add food
                  </button>
                </div>
                {rows.length ? (
                  <ul>
                    {rows.map((entry) => (
                      <li key={entry.id}>
                        <div className="diary-food">
                          <strong>{entry.food.name}</strong>
                          <span>
                            {format(entry.servings)}{" "}
                            {entry.servings === 1 ? "serving" : "servings"} ·{" "}
                            {entry.food.serving}
                          </span>
                        </div>
                        <span className="diary-entry-calories">
                          {format(
                            entry.food.nutrients.calories_kcal === null
                              ? null
                              : entry.food.nutrients.calories_kcal *
                                  entry.servings,
                          )}
                          <small> kcal</small>
                        </span>
                        <div className="diary-row-actions">
                          <button
                            className="diary-icon"
                            aria-label={`Edit ${entry.food.name}`}
                            title="Edit portion"
                            disabled={busy}
                            onClick={() => {
                              setEditing(entry);
                              setMessage("");
                            }}
                          >
                            <svg
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.7"
                              aria-hidden="true"
                            >
                              <path d="m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15Z" />
                            </svg>
                          </button>
                          <button
                            className="diary-icon"
                            aria-label={`Remove ${entry.food.name}`}
                            title="Remove food"
                            disabled={busy}
                            onClick={() => void change(entry)}
                          >
                            <svg
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.7"
                              aria-hidden="true"
                            >
                              <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7" />
                            </svg>
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="diary-empty">No foods logged.</p>
                )}
              </section>
            );
          })}
        </section>
        <aside className="diary-micros">
          <h2>Micronutrients</h2>
          {nutrientFields.slice(4).map(([key, label, unit]) => (
            <section aria-label={label} key={key}>
              <h3>{label}</h3>
              <p>
                <strong>{format(totals[key].consumed)}</strong> /{" "}
                {format(goals?.targets[key] ?? null)} {unit}
              </p>
              {!totals[key].complete && (
                <small>Incomplete nutrition data</small>
              )}
            </section>
          ))}
        </aside>
      </div>
      {!editing && <p role="status">{message}</p>}
      {!editing && message.includes("another device") && (
        <button
          className="secondary"
          disabled={busy}
          onClick={() => {
            setEditing(null);
            setMessage("");
            setLoading(true);
            setLoadError(false);
            setReload((value) => value + 1);
          }}
        >
          Reload diary
        </button>
      )}
      {addingMeal && gateway && (
        <FoodSearch
          day={day}
          meal={addingMeal}
          gateway={gateway}
          onClose={() => setAddingMeal(null)}
          onLogged={(entry) => {
            setAddingMeal(null);
            if (entry.day !== day) onChangeDay(entry.day);
            else
              setEntries((current) => [
                ...current.filter((row) => row.id !== entry.id),
                entry,
              ]);
            setMessage("Food logged.");
          }}
        />
      )}
      {editing && (
        <PortionEditor
          entry={editing}
          pending={busy}
          message={message}
          onSave={(portion) => void change(editing, portion)}
          onReload={() => {
            setEditing(null);
            setMessage("");
            setLoading(true);
            setLoadError(false);
            setReload((value) => value + 1);
          }}
          onClose={() => {
            setEditing(null);
            setMessage("");
          }}
        />
      )}
    </>
  );
}
export default function NutritionDiary({
  userId,
  gateway,
  goals,
  initialDay,
  onEditGoals,
}: {
  userId: string | null;
  gateway?: DiaryGateway;
  goals: NutritionGoals | null;
  initialDay?: string;
  onEditGoals: () => void;
}) {
  const [day, setDay] = useState(initialDay ?? todayDate());
  return (
    <div className="nutrition-diary">
      <div className="diary-heading">
        <h1>Nutrition</h1>
        <label>
          Diary date
          <input
            type="date"
            value={day}
            min="1900-01-01"
            max="2200-12-31"
            onChange={(event) => {
              if (validDay(event.target.value)) setDay(event.target.value);
            }}
          />
        </label>
      </div>
      {userId ? (
        <DiaryDay
          key={`${userId}:${day}`}
          day={day}
          gateway={gateway}
          goals={goals}
          onEditGoals={onEditGoals}
          onChangeDay={setDay}
        />
      ) : (
        <p>
          <a href="#account">Sign in</a> to view your food diary.
        </p>
      )}
    </div>
  );
}
