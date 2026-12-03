import { render } from "./component.test-utils";
import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import MealRequest from "./MealRequest";

const request = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", request);
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());
const state = {
  intent: { restrictions: ["vegetarian"] },
  awaiting: "category",
  asked: ["category"],
};
function reply(value: unknown) {
  return { ok: true, json: async () => value };
}
function send(text: string) {
  fireEvent.change(screen.getByLabelText("Describe your meal"), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
}

it("issue #44 preserves failed interpretation context for follow-ups and provides explicit recovery actions", async () => {
  const pending = {
    intent: { food_style: "sweet", targets: { carbs_g: 20 } },
    pending_messages: ["something sweet and creamy with 20 grams of carbs"],
  };
  request.mockResolvedValue(
    reply({
      status: "recommendation_failed",
      reason: "interpretation_failed",
      state: pending,
    }),
  );
  render(<MealRequest discovery />);
  send("something sweet and creamy with 20 grams of carbs");
  expect(await screen.findByText(/couldn’t reliably interpret/i)).toBeVisible();
  expect(
    screen.queryByText(/What kind of meal would you like/),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Retry" }),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Edit request" }),
  ).toBeVisible();
  send("A drink");
  expect(JSON.parse(request.mock.calls.at(-1)![1].body).state).toEqual(pending);
});

it("issue #44 keeps the unprocessed request after an HTTP failure instead of dropping it on the next message", async () => {
  request.mockResolvedValue({ ok: false, status: 503 });
  render(<MealRequest discovery />);
  send("something creamy with 20 grams of carbs");
  await screen.findByText("Meal suggestions are temporarily unavailable.");
  send("A drink");
  expect(
    JSON.parse(request.mock.calls.at(-1)![1].body).state.pending_messages,
  ).toEqual(["something creamy with 20 grams of carbs"]);
});

it("issue #44 recovers the original request from older chats stuck in the retired generic fallback", async () => {
  const summary = {
    id: "legacy-chat",
    title: "Sweet drink",
    version: 1,
    updated_at: "2026-12-02T12:00:00Z",
  };
  const messages = [
    "help me find something sweet with 20 grams of carbs",
    "I would like a drink",
    "A drink",
  ];
  const turns = messages.map((text) => ({
    text,
    body: "{}",
    reply: {
      status: "needs_clarification",
      state: { intent: {} },
      constraints: {},
      clarifications: [],
      unsupported_details: [],
      message:
        "What kind of meal would you like? You can include a location or nutrition goal.",
    },
  }));
  const gateway = {
    list: vi.fn().mockResolvedValue([summary]),
    load: vi
      .fn()
      .mockResolvedValue({ ...summary, turns, state: { intent: {} } }),
    save: vi
      .fn()
      .mockResolvedValue({ ...summary, version: 2, turns: [], state: {} }),
  };
  request.mockResolvedValue(
    reply({ status: "recommendation_failed", reason: "model_unavailable" }),
  );
  render(<MealRequest discovery userId="student" conversations={gateway} />);
  fireEvent.click(await screen.findByText("Recent chats"));
  fireEvent.click(await screen.findByRole("button", { name: "Sweet drink" }));
  await screen.findByText("A drink", { exact: true });
  send("Please give me a drink option");
  expect(
    JSON.parse(request.mock.calls.at(-1)![1].body).state.pending_messages,
  ).toEqual(messages);
});

it("issue #44 renders candidate-derived choices and sends structured state without replaying the full history", async () => {
  request.mockResolvedValue(
    reply({
      status: "needs_clarification",
      message: "What type of meal sounds good?",
      choices: [{ field: "category", value: "bowl", label: "Bowl" }],
      state,
      constraints: {},
      clarifications: [],
      unsupported_details: [],
    }),
  );
  render(<MealRequest discovery />);
  send("Find a vegetarian meal on Grounds");
  fireEvent.click(await screen.findByRole("button", { name: "Bowl" }));
  expect(request).toHaveBeenCalledTimes(2);
  expect(JSON.parse(request.mock.calls[1][1].body)).toMatchObject({
    discovery: true,
    text: "Bowl",
    state,
  });
  expect(JSON.parse(request.mock.calls[1][1].body)).not.toHaveProperty(
    "history",
  );
});

it("issue #44 renders source status, serving basis, all macros, and daily target notes with functional logging", async () => {
  const onLogMeal = vi.fn();
  request.mockResolvedValue(
    reply({
      status: "recommended",
      explanation: "Fits your dietary requirements.",
      state,
      nutrition_notes: [
        "This meal is 150 calories over your remaining daily calories target.",
      ],
      meal: {
        id: "fixture",
        name: "Falafel Pita",
        location: "The Halal Shack",
        variant: "Standard",
        serving_description: "1 pita",
        nutrition_status: "unverified",
        meal_exchange_status: "unknown",
        quality_warnings: [],
        nutrition: {
          calories_kcal: 450,
          protein_g: 30,
          total_carbohydrate_g: 50,
          total_fat_g: 12,
        },
      },
      alternatives: [],
    }),
  );
  render(<MealRequest discovery onLogMeal={onLogMeal} />);
  send("Find a vegetarian meal");
  expect(await screen.findByText("Falafel Pita")).toBeVisible();
  expect(screen.getByText("1 pita")).toBeVisible();
  expect(
    within(screen.getByLabelText("Nutrition highlights")).getByText("12 g"),
  ).toBeVisible();
  expect(screen.getByText(/150 calories over/)).toBeVisible();
  expect(
    screen.getByText("Provided nutrition · Not independently verified"),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Log meal" }));
  expect(onLogMeal).toHaveBeenCalledWith(
    expect.objectContaining({ id: "fixture" }),
  );
});

it("issue #44 reopens saved interactive chat and preserves its state in the next request", async () => {
  const id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const summary = {
    id,
    title: "Vegetarian lunch",
    version: 2,
    updated_at: "2026-12-02T12:00:00Z",
  };
  const previous = {
    text: "Find a vegetarian meal",
    body: "{}",
    reply: {
      status: "needs_clarification",
      message: "What type of meal sounds good?",
      choices: [{ field: "category", value: "bowl", label: "Bowl" }],
      state,
      constraints: {},
      clarifications: [],
      unsupported_details: [],
    },
  };
  const gateway = {
    list: vi.fn().mockResolvedValue([summary]),
    load: vi.fn().mockResolvedValue({ ...summary, turns: [previous], state }),
    save: vi
      .fn()
      .mockResolvedValue({ ...summary, version: 3, turns: [], state }),
  };
  request.mockResolvedValue(
    reply({ ...previous.reply, message: "Choose a location", choices: [] }),
  );
  render(
    <MealRequest
      discovery
      userId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
      conversations={gateway}
    />,
  );
  fireEvent.click(await screen.findByText("Recent chats"));
  fireEvent.click(
    await screen.findByRole("button", { name: "Vegetarian lunch" }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Bowl" }));
  expect(JSON.parse(request.mock.calls.at(-1)![1].body).state).toEqual(state);
  await screen.findByText("Choose a location");
  expect(gateway.save).toHaveBeenCalledWith(
    expect.objectContaining({ id, turns: expect.any(Array) }),
    2,
    "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  );
});

it("issue #44 shows the actual bowl configuration and remaining daily macros", async () => {
  request.mockResolvedValue(
    reply({
      status: "recommended",
      state,
      explanation: "Matches your request.",
      remaining: { calories_kcal: 600, protein_g: 40, carbs_g: 70, fat_g: 20 },
      meal: {
        id: "bowl",
        name: "Fruit bowl",
        location: "Blenz Bowls",
        nutrition_status: "unverified",
        configuration: [
          { id: "base", name: "Acai base", quantity: 1 },
          { id: "banana", name: "Banana", quantity: 1 },
        ],
        nutrition: {
          calories_kcal: 400,
          protein_g: 10,
          total_carbohydrate_g: 60,
          total_fat_g: 12,
        },
      },
    }),
  );
  render(<MealRequest discovery />);
  send("Find me a bowl");
  expect(await screen.findByText("Acai base")).toBeVisible();
  expect(screen.getByText("Banana")).toBeVisible();
  const progress = screen.getByRole("region", { name: "After this meal" });
  expect(within(progress).getByText("200 kcal left")).toBeVisible();
  expect(within(progress).getByText("30 g left")).toBeVisible();
});
it("issue #44 keeps alternatives interactive and another-meal requests continuous", async () => {
  const log = vi.fn();
  const main = {
    id: "one",
    name: "First meal",
    location: "Saxbys",
    nutrition: { calories_kcal: 400, protein_g: 20 },
    nutrition_status: "unverified",
    dietary: { vegetarian: true, vegan: false },
    metadata_source: "https://example.invalid/menu",
    quality_warnings: ["serving_basis_uncertain"],
  };
  const alternative = {
    ...main,
    id: "two",
    name: "Second meal",
    location: "Otto Turkish Street Food",
  };
  request.mockResolvedValue(
    reply({
      status: "recommended",
      state,
      meal: main,
      alternatives: [alternative],
      remaining: { calories_kcal: 500, protein_g: null },
      explanation: "Matches your request.",
    }),
  );
  render(<MealRequest discovery onLogMeal={log} />);
  send("Show two options");
  fireEvent.click(
    await screen.findByRole("button", { name: "Log Second meal" }),
  );
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ id: "two" }));
  expect(screen.getByRole("img", { name: "Saxbys logo" })).toBeVisible();
  expect(screen.getByRole("img", { name: "Otto logo" })).toBeVisible();
  expect(screen.getAllByText("vegetarian")).toHaveLength(2);
  expect(
    screen.getAllByText("The source serving size includes an assumption."),
  ).toHaveLength(2);
  expect(
    screen.getAllByRole("link", { name: "Dietary information source" })[0],
  ).toHaveAttribute("href", "https://example.invalid/menu");
  fireEvent.click(screen.getByRole("button", { name: "Try another meal" }));
  await screen.findAllByText("First meal");
  expect(request).toHaveBeenCalledTimes(2);
  expect(JSON.parse(request.mock.calls[1][1].body)).toMatchObject({
    state,
    text: "What other options are there?",
  });
});

it("issue #44 does not repeat the retired bowl warning from saved recommendation data", async () => {
  request.mockResolvedValue(
    reply({
      status: "recommended",
      state,
      explanation: "Matches your request.",
      meal: {
        id: "sandwich",
        name: "Ham, Egg & Cheese Melt",
        location: "The Den",
        nutrition: { protein_g: 30 },
      },
      nutrition_notes: [
        "Some bowl customizations weren’t checked. Narrow your search for a more complete comparison.",
        "This meal is 5 g over your remaining daily fat target.",
      ],
    }),
  );
  render(<MealRequest discovery />);
  send("Find a sandwich");
  await screen.findByText("Ham, Egg & Cheese Melt");
  expect(
    screen.queryByText(/Some bowl customizations/),
  ).not.toBeInTheDocument();
  expect(
    screen.getByText("This meal is 5 g over your remaining daily fat target."),
  ).toBeVisible();
});
