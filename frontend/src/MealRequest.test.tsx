import { render } from "./component.test-utils";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MealRequest from "./MealRequest";

const fetchRequest = vi.fn();

beforeEach(() => {
  window.history.replaceState(null, "", "#home");
  localStorage.clear();
  fetchRequest.mockReset();
  vi.stubGlobal("fetch", fetchRequest);
});

afterEach(() => vi.unstubAllGlobals());

function enterRequest(text: string) {
  fireEvent.change(
    screen.getByRole("textbox", { name: "Describe your meal" }),
    {
      target: { value: text },
    },
  );
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
}

describe("issue #2 meal request", () => {
  it("uses an accessible icon control and disables it for an empty draft", () => {
    render(<MealRequest />);
    const send = screen.getByRole("button", { name: "Send message" });
    expect(send).toBeDisabled();
    expect(send).toHaveTextContent(/^$/);
    expect(
      screen.queryByRole("button", { name: "Try an example" }),
    ).not.toBeInTheDocument();
  });

  it("stops a pending reply and restores the unsent text", async () => {
    fetchRequest.mockImplementation(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );
    render(<MealRequest />);
    enterRequest("Lunch under $10");
    fireEvent.click(screen.getByRole("button", { name: "Stop response" }));
    expect(await screen.findByText("Response stopped.")).toBeVisible();
    expect(
      screen.getByRole("textbox", { name: "Describe your meal" }),
    ).toHaveValue("Lunch under $10");
  });

  it("submits a meal request and displays the interpreted budget", async () => {
    fetchRequest.mockResolvedValue({
      ok: true,
      json: async () => ({
        status: "ready",
        original_text: "Lunch under $10",
        constraints: { max_budget_cents: 1000 },
        clarifications: [],
        unsupported_details: [],
      }),
    });
    render(<MealRequest />);
    enterRequest("Lunch under $10");
    expect(await screen.findByText("$10.00")).toBeVisible();
    expect(fetchRequest).toHaveBeenCalledTimes(1);
    const [url, options] = fetchRequest.mock.calls[0];
    expect(url).toBe("/api/requests/interpret");
    expect(options.method).toBe("POST");
    expect(JSON.parse(options.body)).toMatchObject({ text: "Lunch under $10" });
  });

  it("keeps the original request and includes it in a follow-up", async () => {
    fetchRequest.mockResolvedValue({
      ok: true,
      json: async () => ({
        status: "needs_clarification",
        original_text: "Lunch near the library",
        constraints: {},
        clarifications: [
          { field: "location", question: "Which dining location?" },
        ],
        unsupported_details: [],
      }),
    });
    render(<MealRequest />);
    enterRequest("Lunch near the library");
    expect(await screen.findByText("Which dining location?")).toBeVisible();
    expect(screen.getByText("Lunch near the library")).toBeVisible();
    expect(
      screen.getByRole("textbox", { name: "Describe your meal" }),
    ).toHaveValue("");
    enterRequest("Newcomb Hall");
    expect(fetchRequest).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchRequest.mock.calls[1][1].body)).toMatchObject({
      text: "Newcomb Hall",
      history: [
        {
          text: "Lunch near the library",
          questions: ["Which dining location?"],
        },
      ],
    });
    await screen.findByText("Newcomb Hall");
  });

  it("does not send a whitespace-only request", () => {
    render(<MealRequest />);
    enterRequest("   ");
    expect(fetchRequest).not.toHaveBeenCalled();
  });
});

describe("issue #3 request progress", () => {
  it("shows accessible progress, prevents duplicate requests, and clears progress on success", async () => {
    let finishRequest!: () => void;
    fetchRequest.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRequest = () =>
            resolve({
              ok: true,
              json: async () => ({
                status: "ready",
                original_text: "Lunch under $10",
                constraints: { max_budget_cents: 1000 },
                clarifications: [],
                unsupported_details: [],
              }),
            });
        }),
    );
    render(<MealRequest />);

    enterRequest("Lunch under $10");

    const progress = screen.getByText("Sending…");
    expect(progress).toHaveAttribute("role", "status");
    expect(progress).toBeVisible();
    const input = screen.getByRole("textbox", { name: "Describe your meal" });
    fireEvent.submit(input.closest("form")!);
    expect(fetchRequest).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("hoos-eating-meal-selections")).toBeNull();

    finishRequest();

    expect(await screen.findByText("$10.00")).toBeVisible();
    expect(screen.queryByText("Sending…")).not.toBeInTheDocument();
  });

  it("replaces progress with recovery when the pending request rejects", async () => {
    let rejectRequest!: (error: Error) => void;
    fetchRequest.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectRequest = reject;
        }),
    );
    render(<MealRequest />);
    enterRequest("Lunch under $10");
    expect(screen.getByText("Sending…")).toHaveAttribute("role", "status");

    rejectRequest(new TypeError("Network unavailable"));

    expect(
      await screen.findByText("Meal suggestions are temporarily unavailable."),
    ).toBeVisible();
    expect(screen.queryByText("Sending…")).not.toBeInTheDocument();
  });
});

describe("issue #37 chat session boundaries", () => {
  it("starts a fresh chat and restores composer focus", async () => {
    fetchRequest.mockResolvedValue({
      ok: true,
      json: async () => ({
        status: "ready",
        original_text: "lunch",
        constraints: {},
        clarifications: [],
        unsupported_details: [],
      }),
    });
    render(<MealRequest />);
    enterRequest("lunch");
    await screen.findByText("Here’s what I have for your meal.");
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(
      screen.queryByRole("button", { name: "New chat" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: "Describe your meal" }),
    ).toHaveFocus();
  });
  it("validates blank submissions and supports Enter versus Shift+Enter", async () => {
    fetchRequest.mockResolvedValue({
      ok: true,
      json: async () => ({
        status: "ready",
        original_text: "lunch",
        constraints: {},
        clarifications: [],
        unsupported_details: [],
      }),
    });
    render(<MealRequest />);
    const input = screen.getByRole("textbox", { name: "Describe your meal" });
    fireEvent.submit(input.closest("form")!);
    expect(screen.getByText("Describe the meal you want.")).toBeVisible();
    fireEvent.change(input, { target: { value: "lunch" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(fetchRequest).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    await screen.findByText("Here’s what I have for your meal.");
    expect(fetchRequest).toHaveBeenCalledOnce();
  });
  it("falls back safely for unrecognized replies and omits failed provider turns from follow-ups", async () => {
    fetchRequest.mockResolvedValue({
      ok: true,
      json: async () => ({ status: "unrecognized" }),
    });
    render(<MealRequest />);
    enterRequest("lunch");
    await screen.findByRole("button", { name: "Retry" });
    enterRequest("dinner");
    await screen.findAllByRole("button", { name: "Retry" });
    expect(JSON.parse(fetchRequest.mock.calls[1][1].body).history).toEqual([]);
  });
  it("retains no-match requests as context and limits the conversation to twenty turns", async () => {
    fetchRequest.mockResolvedValue({
      ok: true,
      json: async () => ({
        status: "recommendation_failed",
        reason: "no_match",
      }),
    });
    render(<MealRequest />);
    for (let index = 0; index < 20; index++) {
      enterRequest(`meal ${index}`);
      await screen.findByText(`meal ${index}`);
      await screen.findAllByRole("button", { name: "Edit request" });
    }
    expect(JSON.parse(fetchRequest.mock.calls[1][1].body).history).toEqual([
      { text: "meal 0", questions: [] },
    ]);
    enterRequest("one more");
    expect(
      screen.getByText("Start a new chat to send another message."),
    ).toBeVisible();
    expect(fetchRequest).toHaveBeenCalledTimes(20);
  });
});
