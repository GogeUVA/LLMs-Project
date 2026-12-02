import { render } from "./component.test-utils";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FoodSearch from "./FoodSearch";

const fetchFood = vi.fn();
const gateway = {
  loadDay: vi.fn(),
  logFood: vi.fn(),
  updatePortion: vi.fn(),
  removeEntry: vi.fn(),
};
const onLogged = vi.fn(),
  onClose = vi.fn();
const nutrients = {
  calories_kcal: 150,
  protein_g: 3,
  carbs_g: 30,
  fat_g: 1.5,
  calcium_mg: 15,
  iron_mg: 0.75,
  potassium_mg: 450,
  vitamin_d_mcg: null,
};
const searchResult = {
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
    { id: "p10", label: "1 cup (150 g)", nutrients },
    {
      id: "g1",
      label: "1 g",
      nutrients: {
        ...nutrients,
        calories_kcal: 1,
        protein_g: 0.02,
        carbs_g: 0.2,
        fat_g: 0.01,
        calcium_mg: 0.1,
        iron_mg: 0.005,
        potassium_mg: 3,
      },
    },
  ],
};
const response = (body: unknown) => ({ ok: true, json: async () => body });
function openSearch() {
  return render(
    <FoodSearch
      day="2026-11-11"
      meal="lunch"
      gateway={gateway}
      onLogged={onLogged}
      onClose={onClose}
    />,
  );
}
function search(query = "banana") {
  fireEvent.change(screen.getByLabelText("Search foods"), {
    target: { value: query },
  });
  fireEvent.click(screen.getByRole("button", { name: /^Search$/ }));
}
async function chooseFood() {
  search();
  fireEvent.click(
    await screen.findByRole("button", { name: /Fixture banana/ }),
  );
  await screen.findByLabelText("Serving size");
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(() => {
  fetchFood
    .mockReset()
    .mockResolvedValueOnce(response(searchResult))
    .mockResolvedValueOnce(response(detail));
  Object.values(gateway).forEach((mock) => mock.mockReset());
  gateway.logFood.mockImplementation(async (input) => ({
    ...input,
    version: 1,
  }));
  onLogged.mockReset();
  onClose.mockReset();
  vi.stubGlobal("fetch", fetchFood);
});
afterEach(() => vi.unstubAllGlobals());

describe("issue #27 food search and logging", () => {
  it("waits for a meaningful search instead of requesting on every keypress", () => {
    openSearch();
    fireEvent.change(screen.getByLabelText("Search foods"), {
      target: { value: "banana" },
    });
    expect(fetchFood).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: "Log food" }),
    ).not.toBeInTheDocument();
  });
  it("rejects a whitespace search without calling the API", () => {
    openSearch();
    search("   ");
    expect(fetchFood).not.toHaveBeenCalled();
  });
  it("searches the backend without exposing a USDA API key to the browser", async () => {
    openSearch();
    search("  banana  ");
    await screen.findByRole("button", { name: /Fixture banana/ });
    const url = new URL(String(fetchFood.mock.calls[0][0]), "http://localhost");
    expect(url.pathname).toBe("/api/foods/search");
    expect(url.searchParams.get("q")).toBe("banana");
    expect(url.searchParams.get("api_key")).toBeNull();
  });
  it("loads serving options and previews their nutrition before logging", async () => {
    openSearch();
    await chooseFood();
    expect(String(fetchFood.mock.calls[1][0])).toBe("/api/foods/101");
    expect(screen.getByRole("option", { name: "1 cup (150 g)" })).toBeVisible();
    expect(screen.getByRole("option", { name: "1 g" })).toBeVisible();
    expect(gateway.logFood).not.toHaveBeenCalled();
  });
  it("updates the nutrition preview as serving size and amount change", async () => {
    openSearch();
    await chooseFood();
    const preview = screen.getByRole("region", { name: "Nutrition preview" });
    expect(within(preview).getByText("150 kcal")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Serving size"), {
      target: { value: "g1" },
    });
    fireEvent.change(screen.getByLabelText("Servings"), {
      target: { value: "0.5" },
    });
    expect(within(preview).getByText("0.5 kcal")).toBeVisible();
  });
  it("does not display negative nutrition when the entered quantity is invalid", async () => {
    openSearch();
    await chooseFood();
    fireEvent.change(screen.getByLabelText("Servings"), {
      target: { value: "-1" },
    });
    expect(screen.getByLabelText("Servings")).toBeInvalid();
    expect(
      within(
        screen.getByRole("region", { name: "Nutrition preview" }),
      ).queryByText("-150 kcal"),
    ).not.toBeInTheDocument();
  });
  it("logs the selected serving, fractional amount, date and meal", async () => {
    openSearch();
    await chooseFood();
    fireEvent.change(screen.getByLabelText("Serving size"), {
      target: { value: "g1" },
    });
    fireEvent.change(screen.getByLabelText("Servings"), {
      target: { value: "0.5" },
    });
    fireEvent.change(screen.getByLabelText("Meal", { exact: true }), {
      target: { value: "dinner" },
    });
    fireEvent.change(screen.getByLabelText("Log date"), {
      target: { value: "2026-11-10" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Log food" }));
    await waitFor(() => expect(gateway.logFood).toHaveBeenCalledOnce());
    expect(gateway.logFood.mock.calls[0][0]).toMatchObject({
      day: "2026-11-10",
      meal: "dinner",
      servings: 0.5,
      food: {
        source: "usda",
        sourceId: "101",
        name: "Fixture banana",
        serving: "1 g",
        nutrients: { calories_kcal: 1, vitamin_d_mcg: null },
      },
    });
    await waitFor(() =>
      expect(onLogged).toHaveBeenCalledWith(
        expect.objectContaining({ version: 1 }),
      ),
    );
  });
  it("prevents duplicate logging during a pending save", async () => {
    const saving = deferred<unknown>();
    gateway.logFood.mockReturnValue(saving.promise);
    openSearch();
    await chooseFood();
    const button = screen.getByRole("button", { name: "Log food" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(gateway.logFood).toHaveBeenCalledOnce();
    const input = gateway.logFood.mock.calls[0][0];
    await act(async () => saving.resolve({ ...input, version: 1 }));
  });
  it.each(["0", "-1", "1001", ""])(
    "rejects an invalid serving count: %s",
    async (value) => {
      openSearch();
      await chooseFood();
      fireEvent.change(screen.getByLabelText("Servings"), {
        target: { value },
      });
      fireEvent.click(screen.getByRole("button", { name: "Log food" }));
      expect(gateway.logFood).not.toHaveBeenCalled();
    },
  );
  it("preserves choices on save failure and retries with the same request ID", async () => {
    gateway.logFood.mockRejectedValue(new Error("private diagnostic"));
    openSearch();
    await chooseFood();
    fireEvent.change(screen.getByLabelText("Servings"), {
      target: { value: "0.75" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Log food" }));
    await screen.findByText(
      "Couldn’t log this food. Your choices are still here.",
    );
    expect(screen.getByLabelText("Servings")).toHaveValue(0.75);
    fireEvent.click(screen.getByRole("button", { name: "Log food" }));
    await waitFor(() => expect(gateway.logFood).toHaveBeenCalledTimes(2));
    expect(gateway.logFood.mock.calls[1][0].id).toBe(
      gateway.logFood.mock.calls[0][0].id,
    );
    expect(onLogged).not.toHaveBeenCalled();
    expect(screen.queryByText(/private diagnostic/)).not.toBeInTheDocument();
  });
  it("shows an empty result without inventing foods", async () => {
    fetchFood
      .mockReset()
      .mockResolvedValue(response({ foods: [], page: 1, has_more: false }));
    openSearch();
    search();
    expect(await screen.findByText("No foods found.")).toBeVisible();
    expect(gateway.logFood).not.toHaveBeenCalled();
  });
  it("shows a safe search failure and keeps the query available for retry", async () => {
    fetchFood.mockReset().mockRejectedValue(new Error("private diagnostic"));
    openSearch();
    search();
    expect(
      await screen.findByText("Couldn’t search foods. Please try again."),
    ).toBeVisible();
    expect(screen.getByLabelText("Search foods")).toHaveValue("banana");
    expect(screen.queryByText(/private diagnostic/)).not.toBeInTheDocument();
  });
  it("does not enable logging when food details fail to load", async () => {
    fetchFood
      .mockReset()
      .mockResolvedValueOnce(response(searchResult))
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({ detail: "private upstream error" }),
      });
    openSearch();
    search();
    fireEvent.click(
      await screen.findByRole("button", { name: /Fixture banana/ }),
    );
    expect(
      await screen.findByText("Couldn’t load this food. Please try again."),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Log food" }),
    ).not.toBeInTheDocument();
  });
  it("rejects malformed or mismatched detail responses", async () => {
    fetchFood
      .mockReset()
      .mockResolvedValueOnce(response(searchResult))
      .mockResolvedValueOnce(response({ ...detail, fdc_id: 999 }));
    openSearch();
    search();
    fireEvent.click(
      await screen.findByRole("button", { name: /Fixture banana/ }),
    );
    expect(
      await screen.findByText("Couldn’t load this food. Please try again."),
    ).toBeVisible();
    expect(gateway.logFood).not.toHaveBeenCalled();
  });
  it("ignores an old search response after a newer search completes", async () => {
    const old = deferred<unknown>();
    fetchFood
      .mockReset()
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(
        response({
          foods: [
            {
              fdc_id: 102,
              name: "Fixture apple",
              brand: null,
              data_type: "SR Legacy",
            },
          ],
          page: 1,
          has_more: false,
        }),
      );
    openSearch();
    search("banana");
    search("apple");
    await screen.findByRole("button", { name: /Fixture apple/ });
    await act(async () => old.resolve(response(searchResult)));
    expect(
      screen.queryByRole("button", { name: /Fixture banana/ }),
    ).not.toBeInTheDocument();
  });
  it("requests the next page without discarding existing matches", async () => {
    fetchFood
      .mockReset()
      .mockResolvedValueOnce(response({ ...searchResult, has_more: true }))
      .mockResolvedValueOnce(
        response({
          foods: [
            {
              fdc_id: 102,
              name: "Fixture apple",
              brand: null,
              data_type: "SR Legacy",
            },
          ],
          page: 2,
          has_more: false,
        }),
      );
    openSearch();
    search();
    fireEvent.click(
      await screen.findByRole("button", { name: "More results" }),
    );
    await screen.findByRole("button", { name: /Fixture apple/ });
    expect(
      screen.getByRole("button", { name: /Fixture banana/ }),
    ).toBeVisible();
    expect(
      new URL(
        String(fetchFood.mock.calls[1][0]),
        "http://localhost",
      ).searchParams.get("page"),
    ).toBe("2");
  });
  it("offers branded-food filtering without losing the search text", async () => {
    openSearch();
    fireEvent.change(screen.getByLabelText("Food database"), {
      target: { value: "branded" },
    });
    search("Fixture Brand");
    await screen.findByRole("button", { name: /Fixture banana/ });
    expect(
      new URL(
        String(fetchFood.mock.calls[0][0]),
        "http://localhost",
      ).searchParams.get("kind"),
    ).toBe("branded");
  });
  it("closes without writing a diary entry when cancelled", () => {
    openSearch();
    fireEvent.click(screen.getByRole("button", { name: "Close food search" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(gateway.logFood).not.toHaveBeenCalled();
  });
});

describe("issue #37 food search recovery", () => {
  it("rejects unsuccessful search responses and incorrect pages", async () => {
    fetchFood
      .mockReset()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce(response({ ...searchResult, page: 2 }));
    openSearch();
    search();
    expect(
      await screen.findByText("Couldn’t search foods. Please try again."),
    ).toBeVisible();
    search();
    await waitFor(() => expect(fetchFood).toHaveBeenCalledTimes(2));
    expect(
      await screen.findByText("Couldn’t search foods. Please try again."),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Fixture banana/ }),
    ).not.toBeInTheDocument();
  });
  it("retries food details without repeating the search", async () => {
    fetchFood
      .mockReset()
      .mockResolvedValueOnce(response(searchResult))
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce(response(detail));
    openSearch();
    search();
    fireEvent.click(
      await screen.findByRole("button", { name: /Fixture banana/ }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Retry food" }));
    expect(await screen.findByLabelText("Serving size")).toBeVisible();
    expect(fetchFood.mock.calls.map((call) => call[0])).toEqual([
      expect.stringContaining("/search?"),
      "/api/foods/101",
      "/api/foods/101",
    ]);
  });
  it("rejects a malformed saved result and retains the selected food", async () => {
    gateway.logFood.mockResolvedValue({});
    openSearch();
    await chooseFood();
    fireEvent.click(screen.getByRole("button", { name: "Log food" }));
    expect(
      await screen.findByText(
        "Couldn’t log this food. Your choices are still here.",
      ),
    ).toBeVisible();
    expect(onLogged).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Serving size")).toHaveValue("p10");
  });
  it("cancels by Escape and blocks cancellation during a save", async () => {
    const pending = deferred<unknown>();
    gateway.logFood.mockReturnValue(pending.promise);
    openSearch();
    fireEvent(
      screen.getByRole("dialog"),
      new Event("cancel", { cancelable: true, bubbles: false }),
    );
    expect(onClose).toHaveBeenCalledOnce();
    await chooseFood();
    const form = screen
      .getByRole("button", { name: "Log food" })
      .closest("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(gateway.logFood).toHaveBeenCalledOnce();
    expect(
      fireEvent(
        screen.getByRole("dialog"),
        new Event("cancel", { cancelable: true, bubbles: false }),
      ),
    ).toBe(false);
    await act(async () =>
      pending.resolve({ ...gateway.logFood.mock.calls[0][0], version: 1 }),
    );
    expect(onLogged).toHaveBeenCalledOnce();
  });
  it("changes the meal group and allows starting another food search", async () => {
    openSearch();
    await chooseFood();
    fireEvent.change(screen.getByLabelText("Meal"), {
      target: { value: "dinner" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Log food" }));
    await waitFor(() => expect(onLogged).toHaveBeenCalledOnce());
    expect(gateway.logFood.mock.calls[0][0].meal).toBe("dinner");
    fireEvent.click(screen.getByRole("button", { name: "Back to results" }));
    expect(screen.queryByLabelText("Serving size")).not.toBeInTheDocument();
  });
});
