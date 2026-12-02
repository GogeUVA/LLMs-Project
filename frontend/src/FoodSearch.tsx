import { useApiRequest } from "./apiRequest";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  meals,
  nutrientFields,
  parseDiaryEntry,
  validDay,
  validatePortion,
  type DiaryEntry,
} from "./diaryNutrition";
import type { DiaryGateway } from "./diaryGateway";
import {
  parseFoodDetail,
  parseFoodMatches,
  type FoodMatch,
  type FoodDetail,
} from "./foodCatalog";

const format = (value: number) =>
  new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
export default function FoodSearch({
  day,
  meal,
  gateway,
  onLogged,
  onClose,
}: {
  day: string;
  meal: string;
  gateway: DiaryGateway;
  onLogged: (entry: DiaryEntry) => void;
  onClose: () => void;
}) {
  const apiRequest = useApiRequest();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");
  const [matches, setMatches] = useState<FoodMatch[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [submitted, setSubmitted] = useState<{
    query: string;
    kind: string;
  } | null>(null);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [detail, setDetail] = useState<FoodDetail | null>(null);
  const [detailPending, setDetailPending] = useState(false);
  const [detailError, setDetailError] = useState(false);
  const [choice, setChoice] = useState<FoodMatch | null>(null);
  const [portionId, setPortionId] = useState("");
  const [servings, setServings] = useState("1");
  const [logDay, setLogDay] = useState(day);
  const [group, setGroup] = useState(meal);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const dialog = useRef<HTMLDialogElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const searchRequest = useRef<AbortController | null>(null),
    detailRequest = useRef<AbortController | null>(null);
  const searchKey = useRef("");
  const writing = useRef(false),
    mounted = useRef(true);
  const portion = detail?.portions.find((item) => item.id === portionId);
  const quantity = validatePortion(Number(servings)) ? Number(servings) : null;
  useEffect(() => {
    const element = dialog.current;
    const previous = document.activeElement as HTMLElement | null;
    mounted.current = true;
    if (element?.showModal) element.showModal();
    else element?.setAttribute("open", "");
    searchInput.current?.focus();
    return () => {
      mounted.current = false;
      searchRequest.current?.abort();
      detailRequest.current?.abort();
      searchRequest.current = null;
      detailRequest.current = null;
      element?.close?.();
      previous?.focus();
    };
  }, []);
  function edited(change: () => void) {
    change();
    setRequestId(crypto.randomUUID());
    setSaveError("");
  }
  async function findFoods(nextPage = 1) {
    const terms =
      nextPage > 1 && submitted ? submitted : { query: query.trim(), kind };
    if (!terms.query || terms.query.length > 200 || writing.current) return;
    const key = JSON.stringify([terms, nextPage]);
    if (searchRequest.current && searchKey.current === key) return;
    searchRequest.current?.abort();
    detailRequest.current?.abort();
    detailRequest.current = null;
    const controller = new AbortController();
    searchRequest.current = controller;
    searchKey.current = key;
    setSearching(true);
    setSearchError("");
    setDetail(null);
    setDetailError(false);
    setDetailPending(false);
    if (nextPage === 1) {
      setMatches([]);
      setHasMore(false);
    }
    try {
      const params = new URLSearchParams({
        q: terms.query,
        kind: terms.kind,
        page: String(nextPage),
      });
      const response = await apiRequest(`/api/foods/search?${params}`, {
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Search failed");
      const result = parseFoodMatches(await response.json());
      if (result.page !== nextPage) throw new Error("Search page mismatch");
      controller.signal.throwIfAborted();
      setMatches((current) =>
        nextPage === 1
          ? result.foods
          : [
              ...current,
              ...result.foods.filter(
                (food) => !current.some((item) => item.fdc_id === food.fdc_id),
              ),
            ],
      );
      setPage(result.page);
      setHasMore(result.has_more);
      setSubmitted(terms);
      setSearched(true);
    } catch {
      if (!controller.signal.aborted)
        setSearchError("Couldn’t search foods. Please try again.");
    } finally {
      if (searchRequest.current === controller) {
        searchRequest.current = null;
        setSearching(false);
      }
    }
  }
  async function chooseFood(food: FoodMatch) {
    if (writing.current) return;
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    setChoice(food);
    setDetail(null);
    setDetailPending(true);
    setDetailError(false);
    setSaveError("");
    try {
      const response = await apiRequest(`/api/foods/${food.fdc_id}`, {
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Food unavailable");
      const result = parseFoodDetail(await response.json(), food.fdc_id);
      controller.signal.throwIfAborted();
      setDetail(result);
      setPortionId(result.portions[0].id);
      setServings("1");
      setRequestId(crypto.randomUUID());
    } catch {
      if (!controller.signal.aborted) setDetailError(true);
    } finally {
      if (detailRequest.current === controller) {
        detailRequest.current = null;
        setDetailPending(false);
      }
    }
  }
  async function logFood(event: FormEvent) {
    event.preventDefault();
    if (
      !detail ||
      !portion ||
      !validatePortion(Number(servings)) ||
      !validDay(logDay) ||
      writing.current
    )
      return;
    writing.current = true;
    setSaving(true);
    setSaveError("");
    try {
      const input = {
        id: requestId,
        day: logDay,
        meal: group,
        servings: Number(servings),
        food: {
          source: "usda",
          sourceId: String(detail.fdc_id),
          name: detail.name,
          serving: portion.label,
          nutrients: portion.nutrients,
        },
      };
      const result = parseDiaryEntry(await gateway.logFood(input));
      if (!result || result.id !== input.id || result.day !== input.day)
        throw new Error("Invalid saved food");
      if (mounted.current) onLogged(result);
    } catch (error) {
      if (mounted.current)
        setSaveError(
          error &&
            typeof error === "object" &&
            "code" in error &&
            error.code === "DIARY_DUPLICATE"
            ? "This food may already be logged. Check your diary before retrying."
            : "Couldn’t log this food. Your choices are still here.",
        );
    } finally {
      writing.current = false;
      if (mounted.current) setSaving(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="diary-dialog food-search-dialog"
      aria-labelledby="food-search-title"
      onCancel={(event) => {
        if (saving) event.preventDefault();
        else onClose();
      }}
    >
      <div className="food-search-heading">
        <h2 id="food-search-title">Add food</h2>
        <button
          className="diary-icon"
          aria-label="Close food search"
          disabled={saving}
          onClick={onClose}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            aria-hidden="true"
          >
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        </button>
      </div>
      <form
        className="food-search-form"
        onSubmit={(event) => {
          event.preventDefault();
          void findFoods();
        }}
      >
        <div className="food-search-query">
          <label htmlFor="food-search-query">Search foods</label>
          <div className="food-search-input">
            <input
              ref={searchInput}
              id="food-search-query"
              type="search"
              maxLength={200}
              value={query}
              placeholder="Food name or brand"
              disabled={saving}
              onChange={(event) => setQuery(event.target.value)}
            />
            <button
              aria-label="Search"
              disabled={!query.trim() || saving}
              type="submit"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                aria-hidden="true"
              >
                <circle cx="10.5" cy="10.5" r="6.5" />
                <path d="m16 16 5 5" />
              </svg>
            </button>
          </div>
        </div>
        <label>
          Food database
          <select
            value={kind}
            disabled={saving}
            onChange={(event) => {
              setKind(event.target.value);
              searchRequest.current?.abort();
              detailRequest.current?.abort();
              searchRequest.current = null;
              detailRequest.current = null;
              setSearching(false);
              setDetailPending(false);
              setDetail(null);
              setMatches([]);
              setSearched(false);
              setHasMore(false);
              setSearchError("");
            }}
          >
            <option value="all">All foods</option>
            <option value="common">Common foods</option>
            <option value="branded">Branded foods</option>
          </select>
        </label>
      </form>
      {searching && <p role="status">Searching foods…</p>}
      {searchError && <p role="status">{searchError}</p>}
      {searched && !matches.length && !searching && !searchError && (
        <p role="status">No foods found.</p>
      )}
      {!detail && !detailPending && (
        <ul className="food-search-results">
          {matches.map((food) => (
            <li key={food.fdc_id}>
              <button disabled={saving} onClick={() => void chooseFood(food)}>
                <strong>{food.name}</strong>
                <span>{food.brand ?? food.data_type}</span>
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  aria-hidden="true"
                >
                  <path d="m9 5 7 7-7 7" />
                </svg>
              </button>
            </li>
          ))}
        </ul>
      )}
      {!detail && hasMore && (
        <button
          className="secondary"
          disabled={searching || saving}
          onClick={() => void findFoods(page + 1)}
        >
          More results
        </button>
      )}
      {detailPending && <p role="status">Loading food…</p>}
      {detailError && (
        <div>
          <p role="status">Couldn’t load this food. Please try again.</p>
          <button
            className="secondary"
            onClick={() => {
              if (choice) void chooseFood(choice);
            }}
          >
            Retry food
          </button>
        </div>
      )}
      {detail && portion && (
        <form onSubmit={logFood} className="food-log-form">
          <h3>{detail.name}</h3>
          {detail.brand && <p className="diary-muted">{detail.brand}</p>}
          <fieldset disabled={saving} className="diary-log-fields">
            <div className="food-portion-controls">
              <label>
                Serving size
                <select
                  value={portionId}
                  onChange={(event) =>
                    edited(() => setPortionId(event.target.value))
                  }
                >
                  {detail.portions.map((item) => (
                    <option value={item.id} key={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Servings
                <input
                  type="number"
                  required
                  min="0.001"
                  max="1000"
                  step="any"
                  value={servings}
                  onChange={(event) =>
                    edited(() => setServings(event.target.value))
                  }
                />
              </label>
            </div>
            <section
              aria-label="Nutrition preview"
              className="food-nutrition-preview"
            >
              {nutrientFields.map(([key, label, unit]) => (
                <div key={key}>
                  <span>{label}</span>
                  <strong>
                    {portion.nutrients[key] === null || quantity === null
                      ? "—"
                      : `${format(portion.nutrients[key]! * quantity!)} ${unit}`}
                  </strong>
                </div>
              ))}
            </section>
            <div className="food-portion-controls">
              <label>
                Meal
                <select
                  value={group}
                  onChange={(event) =>
                    edited(() => setGroup(event.target.value))
                  }
                >
                  {meals.map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Log date
                <input
                  type="date"
                  required
                  min="1900-01-01"
                  max="2200-12-31"
                  value={logDay}
                  onChange={(event) =>
                    edited(() => setLogDay(event.target.value))
                  }
                />
              </label>
            </div>
            <p role="status">{saveError}</p>
            <div className="diary-actions">
              <button type="submit">{saving ? "Logging…" : "Log food"}</button>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setDetail(null);
                  setSaveError("");
                }}
              >
                Back to results
              </button>
              <a href={detail.source_url} target="_blank" rel="noreferrer">
                USDA source
              </a>
            </div>
          </fieldset>
        </form>
      )}
    </dialog>
  );
}
