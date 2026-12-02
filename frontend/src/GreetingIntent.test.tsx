import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MealRequest from "./MealRequest";
import { render } from "./component.test-utils";

const fetchRequest = vi.fn();
const invitation = {
  status: "needs_clarification",
  original_text: "Hi",
  constraints: {
    dietary: { allergies: [], restrictions: [], preferences: [], dislikes: [] },
  },
  clarifications: [
    { field: "goal", question: "What meal are you looking for?" },
  ],
  unsupported_details: [],
};
function send(text: string) {
  fireEvent.change(
    screen.getByRole("textbox", { name: "Describe your meal" }),
    { target: { value: text } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
}
beforeEach(() => {
  window.history.replaceState(null, "", "#home");
  localStorage.clear();
  sessionStorage.clear();
  fetchRequest
    .mockReset()
    .mockResolvedValue({ ok: true, json: async () => invitation });
  vi.stubGlobal("fetch", fetchRequest);
});
afterEach(() => vi.unstubAllGlobals());

describe("issue #39 greeting interaction", () => {
  it("shows the meal invitation on first load and after reopening chat", async () => {
    for (let session = 0; session < 2; session++) {
      const view = render(<MealRequest />);
      send("Hi");
      expect(
        await screen.findByText("What meal are you looking for?"),
      ).toBeVisible();
      expect(screen.queryByRole("article")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Log meal" }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("textbox", { name: "Describe your meal" }),
      ).toHaveValue("");
      view.unmount();
    }
    expect(fetchRequest).toHaveBeenCalledTimes(2);
    for (const [, options] of fetchRequest.mock.calls)
      expect(JSON.parse(options.body).history).toEqual([]);
  });
  it("accepts a meal request after the greeting invitation", async () => {
    render(<MealRequest />);
    send("Hi");
    await screen.findByText("What meal are you looking for?");
    fetchRequest.mockResolvedValue({
      ok: true,
      json: async () => ({
        ...invitation,
        status: "ready",
        constraints: { goal: "chicken salad" },
        clarifications: [],
      }),
    });
    send("Chicken salad");
    await waitFor(() => expect(fetchRequest).toHaveBeenCalledTimes(2));
    expect(JSON.parse(fetchRequest.mock.calls[1][1].body)).toMatchObject({
      text: "Chicken salad",
      history: [{ text: "Hi", questions: ["What meal are you looking for?"] }],
    });
    expect(await screen.findByText("chicken salad")).toBeVisible();
  });
});
