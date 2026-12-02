import { render } from "./component.test-utils";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NutritionDiary from "./NutritionDiary";

const entry = {
  id: "f412d29f-15e4-4d02-97a8-156b31450273",
  day: "2026-11-11",
  meal: "lunch",
  servings: 1,
  version: 1,
  food: {
    source: "campus",
    sourceId: "synthetic-meal",
    name: "Fixture bowl",
    serving: "1 bowl",
    nutrients: {
      calories_kcal: 400,
      protein_g: 30,
      carbs_g: 40,
      fat_g: 12,
      calcium_mg: 100,
      iron_mg: 2,
      potassium_mg: 300,
      vitamin_d_mcg: null,
    },
  },
};
const goals = {
  mode: "custom",
  survey: null,
  macro_percentages: { protein: 20, carbs: 50, fat: 30 },
  targets: {
    calories_kcal: 2000,
    protein_g: 100,
    carbs_g: 250,
    fat_g: 66.7,
    calcium_mg: 1000,
    iron_mg: 8,
    potassium_mg: 3400,
    vitamin_d_mcg: 15,
  },
  method: "Custom targets",
  calorie_floor_applied: false,
} as const;
const gateway = {
  loadDay: vi.fn(),
  logFood: vi.fn(),
  updatePortion: vi.fn(),
  removeEntry: vi.fn(),
};
const onEditGoals = vi.fn();
function openDiary(userId = "student-a") {
  return render(
    <NutritionDiary
      userId={userId}
      gateway={gateway}
      goals={goals}
      initialDay="2026-11-11"
      onEditGoals={onEditGoals}
    />,
  );
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(() => {
  Object.values(gateway).forEach((mock) => mock.mockReset());
  onEditGoals.mockReset();
  gateway.loadDay.mockResolvedValue([entry]);
  gateway.updatePortion.mockResolvedValue({
    ...entry,
    servings: 0.5,
    version: 2,
  });
  gateway.removeEntry.mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllGlobals());
describe("issue #26 daily nutrition diary", () => {
  it("shows the selected date, daily progress, macros and micronutrients", async () => {
    openDiary();
    expect(await screen.findByText("Fixture bowl")).toBeVisible();
    expect(gateway.loadDay).toHaveBeenCalledWith("2026-11-11");
    const calories = screen.getByRole("region", { name: "Calories" });
    expect(within(calories).getByText("400")).toBeVisible();
    expect(within(calories).getByText("2,000")).toBeVisible();
    expect(within(calories).getByText("1,600")).toBeVisible();
    for (const name of [
      "Protein",
      "Carbs",
      "Fat",
      "Calcium",
      "Iron",
      "Potassium",
      "Vitamin D",
    ])
      expect(screen.getByRole("region", { name })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Lunch" })).toBeVisible();
  });
  it("edits a fractional serving and refreshes totals after a successful save", async () => {
    openDiary();
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit Fixture bowl" }),
    );
    fireEvent.change(screen.getByLabelText("Servings"), {
      target: { value: "0.5" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save portion" }));
    await waitFor(() =>
      expect(gateway.updatePortion).toHaveBeenCalledWith(entry.id, 0.5, 1),
    );
    expect(
      await within(screen.getByRole("region", { name: "Calories" })).findByText(
        "200",
      ),
    ).toBeVisible();
  });
  it("rejects zero servings without saving a fabricated consumed amount", async () => {
    openDiary();
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit Fixture bowl" }),
    );
    fireEvent.change(screen.getByLabelText("Servings"), {
      target: { value: "0" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save portion" }));
    expect(gateway.updatePortion).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Servings")).toBeInvalid();
  });
  it("removes a food only after successful deletion and recalculates progress", async () => {
    openDiary();
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove Fixture bowl" }),
    );
    await waitFor(() =>
      expect(gateway.removeEntry).toHaveBeenCalledWith(entry.id, 1),
    );
    await waitFor(() =>
      expect(screen.queryByText("Fixture bowl")).not.toBeInTheDocument(),
    );
    expect(
      within(screen.getByRole("region", { name: "Calories" })).getByText("0"),
    ).toBeVisible();
  });
  it("keeps the entry and unsaved portion after a failed save", async () => {
    gateway.updatePortion.mockRejectedValue(
      new Error("private database diagnostic"),
    );
    openDiary();
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit Fixture bowl" }),
    );
    fireEvent.change(screen.getByLabelText("Servings"), {
      target: { value: "0.75" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save portion" }));
    expect(
      await screen.findByText("Couldn’t save this portion. Please try again."),
    ).toBeVisible();
    expect(screen.getByLabelText("Servings")).toHaveValue(0.75);
    expect(screen.queryByText(/private database/)).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Calories" })).getByText("400"),
    ).toBeVisible();
  });
  it("keeps a logged food when removal fails", async () => {
    gateway.removeEntry.mockRejectedValue(
      new Error("private database diagnostic"),
    );
    openDiary();
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove Fixture bowl" }),
    );
    expect(
      await screen.findByText("Couldn’t remove this food. Please try again."),
    ).toBeVisible();
    expect(screen.getByText("Fixture bowl")).toBeVisible();
  });
  it("prevents duplicate removal while a request is pending", async () => {
    const pending = deferred<void>();
    gateway.removeEntry.mockReturnValue(pending.promise);
    openDiary();
    const button = await screen.findByRole("button", {
      name: "Remove Fixture bowl",
    });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(gateway.removeEntry).toHaveBeenCalledOnce();
    await act(async () => pending.resolve());
  });
  it("ignores a stale day response after the selected date changes", async () => {
    const oldDay = deferred<(typeof entry)[]>();
    gateway.loadDay
      .mockReturnValueOnce(oldDay.promise)
      .mockResolvedValueOnce([]);
    openDiary();
    fireEvent.change(screen.getByLabelText("Diary date"), {
      target: { value: "2026-11-12" },
    });
    await waitFor(() =>
      expect(gateway.loadDay).toHaveBeenCalledWith("2026-11-12"),
    );
    await act(async () => oldDay.resolve([entry]));
    expect(screen.queryByText("Fixture bowl")).not.toBeInTheDocument();
  });
  it("clears account data immediately when the active account changes", async () => {
    const view = openDiary();
    await screen.findByText("Fixture bowl");
    gateway.loadDay.mockReturnValue(new Promise(() => {}));
    view.rerender(
      <NutritionDiary
        userId="student-b"
        gateway={gateway}
        goals={null}
        initialDay="2026-11-11"
        onEditGoals={onEditGoals}
      />,
    );
    expect(screen.queryByText("Fixture bowl")).not.toBeInTheDocument();
    expect(screen.queryByText("2,000")).not.toBeInTheDocument();
  });
  it("offers a safe retry when a day cannot load", async () => {
    gateway.loadDay.mockRejectedValueOnce(new Error("private diagnostic"));
    openDiary();
    fireEvent.click(await screen.findByRole("button", { name: "Retry diary" }));
    expect(await screen.findByText("Fixture bowl")).toBeVisible();
  });
  it("opens the shared goals editor rather than introducing separate targets", async () => {
    openDiary();
    await screen.findByText("Fixture bowl");
    fireEvent.click(screen.getByRole("button", { name: "Edit goals" }));
    expect(onEditGoals).toHaveBeenCalledOnce();
  });
  it("offers an accessible reload inside the portion dialog after a sync conflict", async () => {
    gateway.updatePortion.mockRejectedValue(
      Object.assign(new Error("conflict"), { code: "DIARY_CONFLICT" }),
    );
    openDiary();
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit Fixture bowl" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save portion" }));
    await screen.findByText(
      "This entry changed on another device. Reload your diary before editing.",
    );
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Reload diary",
      }),
    );
    await waitFor(() => expect(gateway.loadDay).toHaveBeenCalledTimes(2));
  });
  it("issue #27 adds a searched food to its meal and updates the diary immediately", async () => {
    const foods = {
      foods: [
        {
          fdc_id: 101,
          name: "Fixture banana",
          brand: null,
          data_type: "SR Legacy",
        },
      ],
      page: 1,
      has_more: false,
    };
    const detail = {
      fdc_id: 101,
      name: "Fixture banana",
      brand: null,
      source_url: "https://fdc.nal.usda.gov/food-details/101/nutrients",
      portions: [
        {
          id: "p10",
          label: "1 cup (150 g)",
          nutrients: {
            ...entry.food.nutrients,
            calories_kcal: 150,
            protein_g: 3,
          },
        },
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce({ ok: true, json: async () => foods })
        .mockResolvedValueOnce({ ok: true, json: async () => detail }),
    );
    gateway.logFood.mockImplementation(async (input) => ({
      ...input,
      version: 1,
    }));
    openDiary();
    fireEvent.click(
      await screen.findByRole("button", { name: "Add food to Lunch" }),
    );
    fireEvent.change(screen.getByLabelText("Search foods"), {
      target: { value: "banana" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Search$/ }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Fixture banana/ }),
    );
    await screen.findByLabelText("Serving size");
    fireEvent.change(screen.getByLabelText("Servings"), {
      target: { value: "0.5" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Log food" }));
    await waitFor(() => expect(gateway.logFood).toHaveBeenCalledOnce());
    expect(gateway.logFood.mock.calls[0][0]).toMatchObject({
      day: "2026-11-11",
      meal: "lunch",
      servings: 0.5,
    });
    expect(
      await within(screen.getByRole("region", { name: "Calories" })).findByText(
        "475",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("keeps a guest diary private by requiring sign-in for synced logs", () => {
    render(
      <NutritionDiary
        userId={null}
        gateway={gateway}
        goals={null}
        initialDay="2026-11-11"
        onEditGoals={onEditGoals}
      />,
    );
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "#account",
    );
    expect(gateway.loadDay).not.toHaveBeenCalled();
  });
});

describe("issue #37 diary recovery controls", () => {
  it("rejects malformed loaded entries and malformed save responses", async () => {
    gateway.loadDay.mockResolvedValueOnce([{ ...entry, day: "2026-11-10" }]);
    openDiary();
    fireEvent.click(await screen.findByRole("button", { name: "Retry diary" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit Fixture bowl" }),
    );
    gateway.updatePortion.mockResolvedValue({});
    fireEvent.click(screen.getByRole("button", { name: "Save portion" }));
    expect(
      await screen.findByText("Couldn’t save this portion. Please try again."),
    ).toBeVisible();
  });
  it("reloads after a deletion conflict without changing nutrition totals", async () => {
    gateway.removeEntry.mockRejectedValue(
      Object.assign(new Error("conflict"), { code: "DIARY_CONFLICT" }),
    );
    openDiary();
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove Fixture bowl" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Reload diary" }),
    );
    await waitFor(() => expect(gateway.loadDay).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Fixture bowl")).toBeVisible();
  });
  it("cancels a portion edit by button and Escape and blocks Escape while saving", async () => {
    const pending = deferred<typeof entry>();
    gateway.updatePortion.mockReturnValue(pending.promise);
    openDiary();
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit Fixture bowl" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit Fixture bowl" }));
    fireEvent(
      screen.getByRole("dialog"),
      new Event("cancel", { cancelable: true, bubbles: false }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit Fixture bowl" }));
    fireEvent.click(screen.getByRole("button", { name: "Save portion" }));
    expect(
      fireEvent(
        screen.getByRole("dialog"),
        new Event("cancel", { cancelable: true, bubbles: false }),
      ),
    ).toBe(false);
    await act(async () => pending.resolve({ ...entry, version: 2 }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("handles an unavailable gateway without showing a fabricated empty diary", async () => {
    render(
      <NutritionDiary
        userId="student"
        goals={null}
        onEditGoals={onEditGoals}
      />,
    );
    expect(await screen.findByText("Couldn’t load your diary.")).toBeVisible();
  });
  it("closes food search and logs food to a different diary date", async () => {
    const foods = {
      foods: [
        {
          fdc_id: 101,
          name: "Fixture banana",
          brand: null,
          data_type: "SR Legacy",
        },
      ],
      page: 1,
      has_more: false,
    };
    const details = {
      fdc_id: 101,
      name: "Fixture banana",
      brand: null,
      portions: [
        { id: "p1", label: "1 banana", nutrients: entry.food.nutrients },
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce({ ok: true, json: async () => foods })
        .mockResolvedValueOnce({ ok: true, json: async () => details }),
    );
    gateway.logFood.mockImplementation(async (input) => ({
      ...input,
      version: 1,
    }));
    openDiary();
    fireEvent.click(
      await screen.findByRole("button", { name: "Add food to Lunch" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Close food search" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add food to Lunch" }));
    fireEvent.change(screen.getByLabelText("Search foods"), {
      target: { value: "banana" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Search$/ }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Fixture banana/ }),
    );
    await screen.findByLabelText("Serving size");
    fireEvent.change(screen.getByLabelText("Log date"), {
      target: { value: "2026-11-12" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Log food" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Diary date")).toHaveValue("2026-11-12"),
    );
  });
});
