import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import LogMeal, { snapshotMenuItem } from "./LogMeal";
const meal = {
  id: "fixture",
  name: "Fixture meal",
  location: "Test kitchen",
  serving_size: { amount: 1, unit: "bowl" },
  nutrition: {
    calories_kcal: 400,
    protein_g: 30,
    total_carbohydrate_g: 40,
    total_fat_g: 12,
  },
};
describe("issue #26 explicitly logging a recommended meal", () => {
  it("maps source nutrients without inventing missing micronutrients", () => {
    expect(snapshotMenuItem(meal)?.nutrients).toMatchObject({
      carbs_g: 40,
      fat_g: 12,
      vitamin_d_mcg: null,
    });
    expect(snapshotMenuItem({ ...meal, serving_size: null })).toBeUndefined();
  });
  it("saves date, meal group, fractional portion and unscaled nutrition", async () => {
    const gateway = {
      loadDay: vi.fn(),
      logFood: vi.fn(),
      updatePortion: vi.fn(),
      removeEntry: vi.fn(),
    };
    gateway.logFood.mockResolvedValue({});
    render(<LogMeal meal={meal} gateway={gateway} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Log date"), {
      target: { value: "2026-11-11" },
    });
    fireEvent.change(screen.getByLabelText("Meal"), {
      target: { value: "dinner" },
    });
    fireEvent.change(screen.getByLabelText("Servings"), {
      target: { value: "0.5" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Log meal" }));
    await waitFor(() => expect(gateway.logFood).toHaveBeenCalledOnce());
    expect(gateway.logFood.mock.calls[0][0]).toMatchObject({
      day: "2026-11-11",
      meal: "dinner",
      servings: 0.5,
      food: { nutrients: { calories_kcal: 400 } },
    });
    expect(
      await screen.findByRole("link", { name: "View diary" }),
    ).toHaveAttribute("href", "#nutrition");
  });
  it("keeps edits on failure and retries with the same request ID", async () => {
    const gateway = {
      loadDay: vi.fn(),
      logFood: vi.fn(),
      updatePortion: vi.fn(),
      removeEntry: vi.fn(),
    };
    gateway.logFood.mockRejectedValue(new Error("private diagnostic"));
    render(<LogMeal meal={meal} gateway={gateway} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Servings"), {
      target: { value: "0.75" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Log meal" }));
    await screen.findByText("Couldn’t log this meal. Please try again.");
    expect(screen.getByLabelText("Servings")).toHaveValue(0.75);
    fireEvent.click(screen.getByRole("button", { name: "Log meal" }));
    await waitFor(() => expect(gateway.logFood).toHaveBeenCalledTimes(2));
    expect(gateway.logFood.mock.calls[0][0].id).toBe(
      gateway.logFood.mock.calls[1][0].id,
    );
    expect(screen.queryByText(/private diagnostic/)).not.toBeInTheDocument();
  });
});

it("issue #37 explains duplicate logs and supports dialog cancellation", async () => {
  const gateway = {
    loadDay: vi.fn(),
    logFood: vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error("duplicate"), { code: "DIARY_DUPLICATE" }),
      ),
    updatePortion: vi.fn(),
    removeEntry: vi.fn(),
  };
  const onClose = vi.fn();
  render(<LogMeal meal={meal} gateway={gateway} onClose={onClose} />);
  fireEvent.submit(
    screen.getByRole("button", { name: "Log meal" }).closest("form")!,
  );
  expect(
    await screen.findByText(
      "This meal may already be logged. Check your diary before retrying.",
    ),
  ).toBeVisible();
  fireEvent(
    screen.getByRole("dialog"),
    new Event("cancel", { cancelable: true, bubbles: false }),
  );
  expect(onClose).toHaveBeenCalledOnce();
});

it("issue #37 blocks invalid and duplicate submissions and escape during a save", async () => {
  let resolve!: () => void;
  const gateway = {
    loadDay: vi.fn(),
    logFood: vi.fn().mockImplementation(
      () =>
        new Promise<void>((done) => {
          resolve = done;
        }),
    ),
    updatePortion: vi.fn(),
    removeEntry: vi.fn(),
  };
  const onClose = vi.fn();
  render(<LogMeal meal={meal} gateway={gateway} onClose={onClose} />);
  const form = screen
    .getByRole("button", { name: "Log meal" })
    .closest("form")!;
  fireEvent.change(screen.getByLabelText("Servings"), {
    target: { value: "0" },
  });
  fireEvent.submit(form);
  expect(gateway.logFood).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Servings"), {
    target: { value: "1" },
  });
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(gateway.logFood).toHaveBeenCalledOnce();
  expect(
    fireEvent(
      screen.getByRole("dialog"),
      new Event("cancel", { cancelable: true, bubbles: false }),
    ),
  ).toBe(false);
  expect(onClose).not.toHaveBeenCalled();
  resolve();
  expect(await screen.findByText("Meal logged.")).toBeVisible();
});

it("issue #44 logs the source serving basis without scaling a purchased package", () => {
  const snapshot = snapshotMenuItem({
    ...meal,
    serving_description: "1/6 package (1 serving)",
    serving_size: { amount: 1, unit: "source serving" },
  });
  expect(snapshot?.serving).toBe("1/6 package (1 serving)");
  expect(snapshot?.nutrients.calories_kcal).toBe(400);
});
