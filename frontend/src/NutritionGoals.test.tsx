import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Profile from "./Profile";
import { loadProfile, storageKey } from "./profileStorage";

const fetchGoals = vi.fn();
const profile = {
  name: "Jordan",
  age: "21",
  height: "70",
  weight: "176.369809747902",
  dietary: {
    allergies: ["peanut"],
    restrictions: [],
    preferences: [],
    dislikes: [],
  },
};
const survey = {
  age: 21,
  sex: "male",
  height_inches: 70,
  weight_lbs: 176.369809747902,
  activity: "sedentary",
  goal: "maintain",
  pregnant_or_breastfeeding: false,
};
const plan = {
  mode: "estimate",
  survey,
  macro_percentages: { protein: 20, carbs: 50, fat: 30 },
  targets: {
    calories_kcal: 2174,
    protein_g: 108.7,
    carbs_g: 271.8,
    fat_g: 72.5,
    calcium_mg: 1000,
    iron_mg: 8,
    potassium_mg: 3400,
    vitamin_d_mcg: 15,
  },
  method: "Mifflin-St Jeor",
  calorie_floor_applied: false,
};

beforeEach(() => {
  localStorage.clear();
  fetchGoals.mockReset();
  fetchGoals.mockResolvedValue({ ok: true, json: async () => plan });
  vi.stubGlobal("fetch", fetchGoals);
});
afterEach(() => vi.unstubAllGlobals());

function openSurvey() {
  render(<Profile initialProfile={profile} />);
  fireEvent.click(screen.getByRole("button", { name: "Set nutrition goals" }));
}

function completeSurvey() {
  fireEvent.change(screen.getByLabelText("Calculation sex"), {
    target: { value: "male" },
  });
  fireEvent.change(screen.getByLabelText("Activity level"), {
    target: { value: "sedentary" },
  });
  fireEvent.change(screen.getByLabelText("Pregnant or breastfeeding"), {
    target: { value: "no" },
  });
  fireEvent.click(screen.getByRole("radio", { name: "Maintain weight" }));
}

describe("issue #25 nutrition-goal survey", () => {
  it("uses profile measurements to calculate and save daily targets", async () => {
    openSurvey();
    completeSurvey();
    fireEvent.click(screen.getByRole("button", { name: "Calculate targets" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Daily calories")).toHaveValue(2174),
    );
    const [url, options] = fetchGoals.mock.calls[0];
    expect(url).toBe("/api/nutrition/goals/calculate");
    expect(JSON.parse(options.body)).toMatchObject({
      mode: "estimate",
      survey,
    });
    expect(screen.getByLabelText("Protein (g)")).toHaveValue(108.7);
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() =>
      expect(loadProfile()).toMatchObject({
        name: profile.name,
        dietary: profile.dietary,
        nutritionGoals: plan,
      }),
    );
  });

  it("keeps saved goals editable when a profile is reopened", async () => {
    localStorage.setItem(
      storageKey,
      JSON.stringify({ ...profile, units: "imperial", nutritionGoals: plan }),
    );
    render(<Profile />);
    expect(screen.getByLabelText("Daily calories")).toHaveValue(2174);
    expect(screen.getByLabelText("Calcium (mg)")).toHaveValue(1000);
    fireEvent.change(screen.getByLabelText("Calcium (mg)"), {
      target: { value: "1100" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() =>
      expect(loadProfile()).toMatchObject({
        nutritionGoals: { targets: { calcium_mg: 1100 } },
      }),
    );
  });

  it("recalculates macro grams when calories change while preserving micronutrients", async () => {
    render(<Profile initialProfile={{ ...profile, nutritionGoals: plan }} />);
    fireEvent.change(screen.getByLabelText("Daily calories"), {
      target: { value: "2000" },
    });
    expect(screen.getByLabelText("Protein (g)")).toHaveValue(100);
    expect(screen.getByLabelText("Carbs (g)")).toHaveValue(250);
    expect(screen.getByLabelText("Fat (g)")).toHaveValue(66.7);
    expect(screen.getByLabelText("Iron (mg)")).toHaveValue(8);
  });

  it("requires recalculation after a survey measurement changes", async () => {
    render(<Profile initialProfile={{ ...profile, nutritionGoals: plan }} />);
    fireEvent.change(screen.getByLabelText("Weight (lbs)"), {
      target: { value: "180" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect(
      await screen.findByText(
        "Recalculate your targets after changing your survey details.",
      ),
    ).toBeVisible();
    expect(localStorage.getItem(storageKey)).toBeNull();
  });

  it("preserves survey answers and shows a safe error if calculation fails", async () => {
    fetchGoals.mockRejectedValue(new Error("private server diagnostic"));
    openSurvey();
    completeSurvey();
    fireEvent.click(screen.getByRole("button", { name: "Calculate targets" }));
    expect(
      await screen.findByText(
        "Couldn’t calculate your targets. Please try again.",
      ),
    ).toBeVisible();
    expect(screen.getByLabelText("Activity level")).toHaveValue("sedentary");
    expect(
      screen.getByRole("button", { name: "Calculate targets" }),
    ).toBeEnabled();
    expect(
      screen.queryByText("private server diagnostic"),
    ).not.toBeInTheDocument();
  });

  it("passes nutrient goals to the signed-in profile save", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    render(
      <Profile
        initialProfile={{ ...profile, nutritionGoals: plan }}
        onSave={save}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        ...profile,
        nutritionGoals: plan,
      }),
    );
  });

  it("keeps older profiles usable without inventing nutrition goals", () => {
    localStorage.setItem(
      storageKey,
      JSON.stringify({ ...profile, units: "imperial" }),
    );
    render(<Profile />);
    expect(screen.getByLabelText("Name")).toHaveValue("Jordan");
    expect(
      screen.getByRole("button", { name: "Set nutrition goals" }),
    ).toBeVisible();
    expect(screen.queryByLabelText("Daily calories")).not.toBeInTheDocument();
    expect(loadProfile()).not.toHaveProperty("nutritionGoals");
  });

  it("explains an invalid macro ratio before saving", async () => {
    render(<Profile initialProfile={{ ...profile, nutritionGoals: plan }} />);
    fireEvent.change(screen.getByLabelText("Protein (%)"), {
      target: { value: "40" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect(
      await screen.findByText("Macro percentages must total 100."),
    ).toBeVisible();
    expect(localStorage.getItem(storageKey)).toBeNull();
  });

  it("supports custom targets without requiring calculation sex or activity", async () => {
    fetchGoals.mockResolvedValue({
      ok: true,
      json: async () => ({
        ...plan,
        mode: "custom",
        survey: null,
        targets: {
          ...plan.targets,
          calories_kcal: 2000,
          protein_g: 100,
          carbs_g: 250,
          fat_g: 66.7,
        },
      }),
    });
    openSurvey();
    fireEvent.click(screen.getByRole("radio", { name: "Set custom targets" }));
    for (const [label, value] of [
      ["Daily calories", "2000"],
      ["Calcium (mg)", "1000"],
      ["Iron (mg)", "8"],
      ["Potassium (mg)", "3400"],
      ["Vitamin D (mcg)", "15"],
    ]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(screen.getByRole("button", { name: "Apply targets" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Protein (g)")).toHaveValue(100),
    );
    expect(JSON.parse(fetchGoals.mock.calls[0][1].body)).toMatchObject({
      mode: "custom",
      survey: null,
      calories_kcal: 2000,
    });
  });
});
