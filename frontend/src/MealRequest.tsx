import { useConversationSync } from "./useConversationSync";
import type { ConversationGateway } from "./conversationGateway";
import { useApiRequest } from "./apiRequest";
import {
  useEffect,
  useRef,
  useState,
  useImperativeHandle,
  type Ref,
  type FormEvent,
} from "react";
import { ChatResponseError, readChatReply } from "./chatResponse";
import { loadProfile } from "./profileStorage";
import type { DietaryDraft } from "./DietaryFields";
import RecommendationDetails, {
  type MenuItemRecord,
} from "./components/RecommendationDetails";
import {
  getOrCreateSelectionSessionId,
  loadMealSelections,
  recordMealSelection,
} from "./selectionStorage";

type SearchState = Record<string, unknown>;
type RefinementChoice = { field: string; value: string; label: string };
interface Review {
  message?: string;
  choices?: RefinementChoice[];
  state?: SearchState;
  status: "ready" | "needs_clarification";
  constraints: {
    goal?: string;
    max_budget_cents?: number;
    location?: string;
    meal_time?: string;
    nutrition?: {
      min_protein_grams?: number;
      max_calories?: number;
      min_protein_exclusive?: boolean;
      max_calories_exclusive?: boolean;
    };
    dietary?: DietaryDraft;
  };
  clarifications: { field: string; question: string }[];
  unsupported_details: string[];
}

const currency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

function RequestReview({
  review,
  onChoice,
  disabled,
}: {
  review: Review;
  onChoice?: (choice: RefinementChoice) => void;
  disabled?: boolean;
}) {
  const { goal, max_budget_cents, location, meal_time, nutrition, dietary } =
    review.constraints;
  const details = [
    ["Goal", goal],
    [
      "Maximum budget",
      max_budget_cents == null ? "" : currency.format(max_budget_cents / 100),
    ],
    ["Location", location],
    ["Meal time", meal_time],
    [
      "Protein",
      nutrition?.min_protein_grams == null
        ? ""
        : `${nutrition.min_protein_exclusive ? "More than" : "At least"} ${nutrition.min_protein_grams} g`,
    ],
    [
      "Calories",
      nutrition?.max_calories == null
        ? ""
        : `${nutrition.max_calories_exclusive ? "Under" : "Up to"} ${nutrition.max_calories} kcal`,
    ],
    ["Allergies", dietary?.allergies.join(", ")],
    ["Dietary requirements", dietary?.restrictions.join(", ")],
    ["Preferences", dietary?.preferences.join(", ")],
    ["Disliked foods", dietary?.dislikes.join(", ")],
  ].filter(([, value]) => value);

  return (
    <div className="meal-review">
      {review.message && <p>{review.message}</p>}
      {review.choices && onChoice && (
        <div className="chat-choices" aria-label="Refine your meal">
          {review.choices.map((choice) => (
            <button
              type="button"
              key={`${choice.field}-${choice.value}`}
              disabled={disabled}
              onClick={() => onChoice(choice)}
            >
              {choice.label}
              <span aria-hidden="true">↗</span>
            </button>
          ))}
        </div>
      )}
      {review.clarifications.map(({ field, question }, index) => (
        <p key={`${field}-${index}`}>{question}</p>
      ))}
      {review.status === "ready" && <p>Here’s what I have for your meal.</p>}
      {review.status === "ready" && details.length > 0 && (
        <dl>
          {details.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {review.unsupported_details.length > 0 && (
        <p>
          <strong>Details we can’t check yet</strong>{" "}
          {review.unsupported_details.join("; ")}
        </p>
      )}
    </div>
  );
}

function MealSelectionAction({
  meal,
  selected,
  onSelect,
  onAlternative,
}: {
  meal: MenuItemRecord;
  selected: boolean;
  onSelect: (meal: MenuItemRecord) => void;
  onAlternative?: (meal: MenuItemRecord) => void;
}) {
  return (
    <div className="meal-selection">
      <button
        type="button"
        aria-label={`Select ${meal.name}`}
        disabled={selected}
        onClick={() => onSelect(meal)}
      >
        {selected ? "Selected" : "Select this meal"}
      </button>
      {onAlternative && (
        <button type="button" onClick={() => onAlternative(meal)}>
          Try another meal
        </button>
      )}
      {selected && (
        <p role="status" aria-label="Meal selection">
          Selected {meal.name} for this session.
        </p>
      )}
    </div>
  );
}

interface Turn {
  text: string;
  body: string;
  reply?: Review | RecommendationFailure | RecommendedMeal;
}

interface RecommendedMeal {
  status: "recommended";
  meal: MenuItemRecord;
  explanation: string;
  unsupported_details?: string[];
  state?: SearchState;
  alternatives?: MenuItemRecord[];
  nutrition_notes?: string[];
  remaining?: Record<string, number | null>;
  goals?: Record<string, number | null>;
}

const recoveryMessages = {
  no_match: "I couldn’t verify a meal that meets your requirements.",
  no_alternative:
    "There is no other verified meal that meets your requirements.",
  model_unavailable: "Meal suggestions are temporarily unavailable.",
  interpretation_failed:
    "I couldn’t reliably interpret that request. Retry, edit your request, or start a new chat.",
  timeout: "The meal search took too long.",
  correction_exhausted: "I couldn’t verify the suggested meals.",
  invalid_recommendation: "I couldn’t verify the suggested meal.",
} as const;

interface RecommendationFailure {
  status: "recommendation_failed";
  reason: keyof typeof recoveryMessages;
  state?: SearchState;
}

function failure(
  reason: RecommendationFailure["reason"],
  state?: SearchState,
): RecommendationFailure {
  return {
    status: "recommendation_failed",
    reason,
    ...(state ? { state } : {}),
  };
}

function failedRequestState(turn: Turn): SearchState {
  let state: SearchState = {};
  try {
    const value = JSON.parse(turn.body).state;
    if (value && typeof value === "object" && !Array.isArray(value))
      state = value;
  } catch {
    // Historical chat bodies may predate the structured request format.
  }
  const pending = Array.isArray(state.pending_messages)
    ? state.pending_messages.filter(
        (value): value is string =>
          typeof value === "string" && value.length > 0 && value.length <= 2000,
      )
    : [];
  return {
    ...state,
    pending_messages: pending.length < 6 ? [...pending, turn.text] : pending,
  };
}

function continuationState(turns: Turn[]): SearchState | undefined {
  const state = turns.at(-1)?.reply?.state;
  const unresolved: string[] = [];
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const reply = turns[index].reply;
    if (
      !isReview(reply) ||
      reply.message !==
        "What kind of meal would you like? You can include a location or nutrition goal."
    )
      break;
    unresolved.unshift(turns[index].text);
  }
  // Recover input that older replies failed to include in structured state.
  return unresolved.length
    ? { ...state, pending_messages: unresolved.slice(0, 6) }
    : state;
}

function isReview(reply: Turn["reply"]): reply is Review {
  return reply?.status === "ready" || reply?.status === "needs_clarification";
}

function recoveryReply(reply: Turn["reply"]): NonNullable<Turn["reply"]> {
  if (
    reply?.status === "recommended" &&
    typeof reply.meal?.id === "string" &&
    typeof reply.meal.name === "string" &&
    typeof reply.explanation === "string"
  ) {
    return reply;
  }
  if (
    isReview(reply) &&
    reply.constraints &&
    Array.isArray(reply.clarifications) &&
    Array.isArray(reply.unsupported_details)
  ) {
    return reply;
  }
  if (
    reply?.status === "recommendation_failed" &&
    Object.hasOwn(recoveryMessages, reply.reason)
  ) {
    const state = reply.state;
    return failure(
      reply.reason,
      state && typeof state === "object" && !Array.isArray(state)
        ? state
        : undefined,
    );
  }
  return failure("model_unavailable");
}

const maxRequestLength = 2000;

export default function MealRequest({
  dietary,
  onLogMeal,
  composerRef,
  discovery = false,
  userId = null,
  conversations,
}: {
  userId?: string | null;
  conversations?: ConversationGateway;
  discovery?: boolean;
  composerRef?: Ref<{ fill(text: string): void }>;
  dietary?: DietaryDraft;
  onLogMeal?: (meal: MenuItemRecord) => void;
} = {}) {
  const apiRequest = useApiRequest();
  const [selectionSessionId] = useState(getOrCreateSelectionSessionId);
  const [selectedMealId, setSelectedMealId] = useState(
    () =>
      [...loadMealSelections()]
        .reverse()
        .find(({ sessionId }) => sessionId === selectionSessionId)?.mealId,
  );
  const [text, setText] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const chatHistory = useConversationSync(userId, conversations, (saved) => {
    const restored = saved
      .filter(
        (value): value is Turn =>
          !!value &&
          typeof value === "object" &&
          typeof (value as Turn).text === "string" &&
          typeof (value as Turn).body === "string",
      )
      .map((turn) => ({
        ...turn,
        reply: turn.reply ? recoveryReply(turn.reply) : undefined,
      }));
    setTurns(restored);
    setText("");
  });
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const activeRequest = useRef<AbortController | null>(null);
  const description = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(
    composerRef,
    () => ({
      fill(value: string) {
        setText(value);
        description.current?.focus();
      },
    }),
    [],
  );
  const latestMessage = useRef<HTMLDivElement>(null);
  const conversationLog = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState<
    "sending" | "thinking" | "correcting"
  >("sending");

  useEffect(() => {
    const log = conversationLog.current;
    const latest = latestMessage.current;
    if (turns.length && log && latest) {
      const top = discovery
        ? log.scrollTop +
          latest.getBoundingClientRect().top -
          log.getBoundingClientRect().top
        : log.scrollHeight;
      // Scroll only the transcript; scrollIntoView can also move the document.
      log.scrollTo?.({ top, behavior: "instant" });
    }
  }, [turns, pending, discovery]);

  useEffect(() => () => activeRequest.current?.abort(), []);

  function editMessage(value: string) {
    setText(value);
    setMessage("");
  }

  function selectMeal(meal: MenuItemRecord) {
    recordMealSelection({
      mealId: meal.id,
      sessionId: selectionSessionId,
    });
    setSelectedMealId(meal.id);
  }

  function requestAlternative(turn: Turn, index: number, mealId: string) {
    if (discovery) {
      const body = JSON.stringify({
        text: "What other options are there?",
        discovery: true,
        recommend: true,
        state: turn.reply?.state,
      });
      void send({ text: "Show me another option.", body }, turns);
      return;
    }
    const request = JSON.parse(turn.body);
    const excludedMealIds = Array.isArray(request.excluded_meal_ids)
      ? request.excluded_meal_ids
      : [];
    const body = JSON.stringify({
      ...request,
      excluded_meal_ids: [...new Set([...excludedMealIds, mealId])],
    });
    setMessage("");
    void send({ text: turn.text, body }, turns.slice(0, index));
  }

  function startNewChat() {
    chatHistory.reset();
    setTurns([]);
    editMessage("");
    description.current?.focus();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (activeRequest.current || chatHistory.loading) return;
    if (!text.trim()) {
      setMessage("Describe the meal you want.");
      return;
    }

    if (turns.length >= 20) {
      setMessage("Start a new chat to send another message.");
      return;
    }
    const history = turns.flatMap(({ text, reply }) => {
      if (isReview(reply)) {
        return [
          {
            text,
            questions: reply.clarifications.map(({ question }) => question),
          },
        ];
      }
      if (
        reply?.status === "recommended" ||
        (reply?.status === "recommendation_failed" &&
          [
            "no_match",
            "invalid_recommendation",
            "correction_exhausted",
          ].includes(reply.reason))
      ) {
        return [{ text, questions: [] }];
      }
      return [];
    });
    const body = JSON.stringify(
      discovery
        ? {
            text,
            discovery: true,
            recommend: true,
            state: continuationState(turns),
          }
        : {
            text,
            history,
            dietary: dietary ?? loadProfile().dietary,
            recommend: true,
          },
    );
    editMessage("");
    await send({ text, body }, turns);
  }

  function choose(choice: RefinementChoice) {
    if (activeRequest.current || turns.length >= 20) return;
    const body = JSON.stringify({
      text: choice.value === "any" ? "No preference" : choice.label,
      discovery: true,
      recommend: true,
      state: continuationState(turns),
    });
    void send({ text: choice.label, body }, turns);
  }

  async function send(turn: Turn, previousTurns: Turn[]) {
    if (activeRequest.current) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    setPending(true);
    setProgress("sending");
    setTurns([...previousTurns, { text: turn.text, body: turn.body }]);
    try {
      const response = await apiRequest("/api/requests/interpret", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/x-ndjson",
        },
        body: turn.body,
      });
      const reply = await readChatReply<Turn["reply"]>(response, setProgress);
      controller.signal.throwIfAborted();
      const resolved = recoveryReply(reply);
      if (
        discovery &&
        resolved.status === "recommendation_failed" &&
        !resolved.state
      ) {
        resolved.state = failedRequestState(turn);
      }
      const completed = [...previousTurns, { ...turn, reply: resolved }];
      setTurns(completed);
      chatHistory.save(completed, resolved.state ?? {}, completed[0].text);
    } catch (error) {
      if (controller.signal.aborted) {
        setTurns(turn.reply ? [...previousTurns, turn] : previousTurns);
        if (!turn.reply) setText(turn.text);
        setMessage("Response stopped.");
      } else {
        const timedOut =
          (error instanceof ChatResponseError &&
            [408, 504].includes(error.status)) ||
          (error instanceof DOMException && error.name === "TimeoutError");
        const reply = failure(
          timedOut ? "timeout" : "model_unavailable",
          discovery ? failedRequestState(turn) : undefined,
        );
        setTurns([...previousTurns, { ...turn, reply }]);
      }
    } finally {
      activeRequest.current = null;
      setPending(false);
    }
  }

  return (
    <section
      className={`meal-request${discovery ? " discovery-chat" : ""}`}
      data-empty={turns.length === 0 || undefined}
      aria-labelledby="meal-request-title"
    >
      <div className="chat-heading">
        <h1 id="meal-request-title">Find a meal on Grounds</h1>
        <div className="chat-heading-actions">
          {conversations && (
            <details
              className="chat-history"
              open={chatHistory.open}
              onToggle={(event) =>
                chatHistory.setOpen(event.currentTarget.open)
              }
            >
              <summary>Recent chats</summary>
              <nav aria-label="Saved meal conversations">
                {chatHistory.summaries.length ? (
                  chatHistory.summaries.map((chat) => (
                    <button
                      type="button"
                      key={chat.id}
                      disabled={pending || chatHistory.loading}
                      onClick={() => void chatHistory.load(chat.id)}
                    >
                      {chat.title}
                    </button>
                  ))
                ) : (
                  <p>No saved chats yet.</p>
                )}
              </nav>
            </details>
          )}
          {turns.length > 0 && (
            <button
              className="chat-icon chat-reset"
              type="button"
              aria-label="New chat"
              title="New chat"
              disabled={pending}
              onClick={startNewChat}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M13 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M10 14l1-4 7-7 3 3-7 7-4 1Z" />
              </svg>
            </button>
          )}
        </div>
      </div>
      {chatHistory.loading && (
        <p className="chat-history-feedback" role="status">
          Loading chat…
        </p>
      )}
      {chatHistory.error && (
        <div className="chat-history-feedback" role="status">
          <p>{chatHistory.error}</p>
          {chatHistory.error.includes("save") && (
            <button type="button" onClick={chatHistory.retry}>
              Retry saving chat
            </button>
          )}
        </div>
      )}
      <div
        className="chat-log"
        role="log"
        aria-label="Meal conversation"
        ref={conversationLog}
      >
        {turns.length === 0 && (
          <p className="meal-request-intro">
            What sounds good? Add a dining spot, nutrition goal, or dietary
            need.
          </p>
        )}
        {turns.map((turn, index) => (
          <div
            className="chat-turn"
            key={index}
            ref={
              discovery && index === turns.length - 1
                ? latestMessage
                : undefined
            }
          >
            <p className="chat-message">
              <span className="request-announcement">You: </span>
              {turn.text}
            </p>
            {turn.reply && (
              <div className="chat-reply">
                <span className="chat-avatar" aria-hidden="true">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    aria-hidden="true"
                  >
                    <circle cx="13" cy="12" r="7" />
                    <circle cx="13" cy="12" r="4" />
                    <path d="M3 4v16M1 4v5h4V4" />
                  </svg>
                </span>
                <div>
                  <span className="request-announcement">Hoos Eating: </span>
                  {turn.reply.status === "recommendation_failed" ? (
                    <div className="chat-recovery">
                      <p>{recoveryMessages[turn.reply.reason]}</p>
                      {index === turns.length - 1 && (
                        <div className="chat-recovery-actions">
                          {(turn.reply.reason === "timeout" ||
                            turn.reply.reason === "interpretation_failed" ||
                            turn.reply.reason === "model_unavailable") && (
                            <button
                              type="button"
                              onClick={() => {
                                setMessage("");
                                void send(turn, turns.slice(0, -1));
                              }}
                            >
                              Retry
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              editMessage(turn.text);
                              description.current?.focus();
                            }}
                          >
                            Edit request
                          </button>
                        </div>
                      )}
                    </div>
                  ) : turn.reply.status === "recommended" ? (
                    <div className="meal-review">
                      <p>{turn.reply.explanation}</p>
                      {turn.reply.nutrition_notes
                        ?.filter(
                          (note) =>
                            note !==
                            "Some bowl customizations weren’t checked. Narrow your search for a more complete comparison.",
                        )
                        .map((note) => (
                          <p className="chat-target-note" key={note}>
                            {note}
                          </p>
                        ))}
                      <RecommendationDetails
                        validation={{ valid: true, mealId: turn.reply.meal.id }}
                        menuItems={[turn.reply.meal]}
                        remaining={turn.reply.remaining}
                      />
                      {turn.reply.alternatives?.map((meal) => (
                        <div className="chat-comparison" key={meal.id}>
                          <RecommendationDetails
                            validation={{ valid: true, mealId: meal.id }}
                            menuItems={[meal]}
                          />
                          {onLogMeal && (
                            <button
                              type="button"
                              onClick={() => onLogMeal(meal)}
                            >
                              Log {meal.name}
                            </button>
                          )}
                        </div>
                      ))}
                      {onLogMeal && (
                        <button
                          className="nutrition-edit-action"
                          onClick={() => {
                            const reply = turn.reply;
                            if (reply?.status === "recommended")
                              onLogMeal(reply.meal);
                          }}
                        >
                          Log meal
                        </button>
                      )}
                      <MealSelectionAction
                        meal={turn.reply.meal}
                        selected={selectedMealId === turn.reply.meal.id}
                        onSelect={selectMeal}
                        onAlternative={
                          index === turns.length - 1
                            ? (meal) => requestAlternative(turn, index, meal.id)
                            : undefined
                        }
                      />
                    </div>
                  ) : (
                    <RequestReview
                      review={turn.reply}
                      onChoice={
                        discovery && index === turns.length - 1
                          ? choose
                          : undefined
                      }
                      disabled={pending}
                    />
                  )}
                </div>
              </div>
            )}
          </div>
        ))}
        {pending && (
          <div className="chat-reply">
            <span className="chat-avatar" aria-hidden="true">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                aria-hidden="true"
              >
                <circle cx="13" cy="12" r="7" />
                <circle cx="13" cy="12" r="4" />
                <path d="M3 4v16M1 4v5h4V4" />
              </svg>
            </span>
            <p className="chat-pending" role="status">
              <span className="chat-pulse" aria-hidden="true" />
              {
                {
                  sending: "Sending…",
                  thinking: "Thinking…",
                  correcting: "Checking another meal…",
                }[progress]
              }
            </p>
          </div>
        )}
        {!discovery && <div ref={latestMessage} />}
      </div>
      <form className="request-form" onSubmit={submit}>
        <p role="status" className="request-message">
          {message}
        </p>
        <label htmlFor="meal-description" className="chat-composer-label">
          Describe your meal
        </label>
        <div className="chat-composer">
          <textarea
            id="meal-description"
            ref={description}
            rows={2}
            maxLength={maxRequestLength}
            value={text}
            placeholder={
              turns.length
                ? "Continue the conversation"
                : "Ask about meals on Grounds"
            }
            readOnly={pending}
            onChange={(event) => editMessage(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
          {pending ? (
            <button
              className="chat-icon chat-send"
              type="button"
              aria-label="Stop response"
              title="Stop response"
              onClick={() => activeRequest.current?.abort()}
            >
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <rect x="7" y="7" width="10" height="10" rx="2" />
              </svg>
            </button>
          ) : (
            <button
              className="chat-icon chat-send"
              type="submit"
              aria-label="Send message"
              title="Send message"
              disabled={!text.trim()}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 19V5m-6 6 6-6 6 6" />
              </svg>
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
