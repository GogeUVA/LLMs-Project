import { render } from "./component.test-utils";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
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
} as const;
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
} as const;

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
  fireEvent.change(screen.getByLabelText("Sex"), {
    target: { value: "male" },
  });
  fireEvent.change(screen.getByLabelText("Activity level"), {
    target: { value: "sedentary" },
  });
  fireEvent.click(screen.getByRole("radio", { name: "Maintain weight" }));
}

describe("issue #25 nutrition-goal survey", () => {
  it("uses profile measurements to calculate and save daily targets", async () => {
    openSurvey();
    completeSurvey();
    expect(await screen.findByText("2,174 kcal")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Calculate targets" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Daily calories")).not.toBeInTheDocument();
    const [url, options] = fetchGoals.mock.calls[0];
    expect(url).toBe("/api/nutrition/goals/calculate");
    expect(JSON.parse(options.body)).toMatchObject({
      mode: "estimate",
      survey,
    });
    expect(screen.getByText("108.7 g")).toBeVisible();
    expect(
      screen.queryByText("Estimated with Mifflin–St Jeor."),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Loss and gain estimates adjust maintenance/),
    ).not.toBeInTheDocument();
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
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("button", { name: /^Done$/ })).toBeVisible();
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
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Daily calories"), {
      target: { value: "2000" },
    });
    expect(screen.getByLabelText("Protein (g)")).toHaveValue(100);
    expect(screen.getByLabelText("Carbs (g)")).toHaveValue(250);
    expect(screen.getByLabelText("Fat (g)")).toHaveValue(66.7);
    expect(screen.getByLabelText("Iron (mg)")).toHaveValue(8);
  });

  it("automatically updates targets after profile measurements change", async () => {
    const updated = {
      ...plan,
      survey: { ...survey, weight_lbs: 180 },
      targets: {
        ...plan.targets,
        calories_kcal: 2193,
        protein_g: 109.7,
        carbs_g: 274.1,
        fat_g: 73.1,
      },
    };
    fetchGoals.mockResolvedValue({ ok: true, json: async () => updated });
    const save = vi.fn().mockResolvedValue(undefined);
    render(
      <Profile
        initialProfile={{ ...profile, nutritionGoals: plan }}
        onSave={save}
      />,
    );
    fireEvent.change(screen.getByLabelText("Weight (lbs)"), {
      target: { value: "180" },
    });
    expect(screen.getByRole("button", { name: "Save profile" })).toBeDisabled();
    expect(await screen.findByText("2,193 kcal")).toBeVisible();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Save profile" }),
      ).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        ...profile,
        weight: "180",
        nutritionGoals: updated,
      }),
    );
  });

  it("preserves survey answers and shows a safe error if calculation fails", async () => {
    fetchGoals.mockRejectedValue(new Error("private server diagnostic"));
    openSurvey();
    completeSurvey();
    expect(
      await screen.findByText(
        "Couldn’t calculate your targets. Please try again.",
      ),
    ).toBeVisible();
    expect(screen.getByLabelText("Activity level")).toHaveValue("sedentary");
    expect(
      screen.getByRole("button", { name: "Retry calculation" }),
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
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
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
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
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
  it("automatically recalculates when the weight goal changes", async () => {
    const updated = {
      ...plan,
      survey: { ...survey, goal: "gain" },
      targets: {
        ...plan.targets,
        calories_kcal: 2424,
        protein_g: 121.2,
        carbs_g: 303,
        fat_g: 80.8,
      },
    };
    fetchGoals.mockResolvedValue({ ok: true, json: async () => updated });
    render(<Profile initialProfile={{ ...profile, nutritionGoals: plan }} />);
    fireEvent.click(screen.getByRole("radio", { name: "Gain weight" }));
    expect(await screen.findByText("2,424 kcal")).toBeVisible();
    expect(JSON.parse(fetchGoals.mock.calls[0][1].body).survey.goal).toBe(
      "gain",
    );
  });

  it("ignores an older response after the survey answers change", async () => {
    let firstReply!: (value: object) => void;
    fetchGoals.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          firstReply = resolve;
        }),
    );
    const updated = {
      ...plan,
      survey: { ...survey, goal: "gain" },
      targets: {
        ...plan.targets,
        calories_kcal: 2424,
        protein_g: 121.2,
        carbs_g: 303,
        fat_g: 80.8,
      },
    };
    fetchGoals.mockResolvedValue({ ok: true, json: async () => updated });
    openSurvey();
    completeSurvey();
    await waitFor(() => expect(fetchGoals).toHaveBeenCalledOnce());
    expect(screen.getByRole("button", { name: "Edit" })).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Gain weight" }));
    expect(await screen.findByText("2,424 kcal")).toBeVisible();
    await act(async () => {
      firstReply({ ok: true, json: async () => plan });
    });
    expect(screen.getByText("2,424 kcal")).toBeVisible();
    expect(screen.queryByText("2,174 kcal")).not.toBeInTheDocument();
  });
  it("identifies invalid measurements without showing raw provider details", async () => {
    fetchGoals.mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => ({
        detail: [
          {
            loc: ["body", "survey", "height_inches"],
            msg: "private diagnostic",
          },
        ],
      }),
    });
    openSurvey();
    completeSurvey();
    expect(
      await screen.findByText("Enter a height between 36 and 96 inches."),
    ).toBeVisible();
    expect(screen.queryByText(/private diagnostic/)).not.toBeInTheDocument();
  });
  it("removes an adult estimate when the profile age is corrected below 18", async () => {
    render(<Profile initialProfile={{ ...profile, nutritionGoals: plan }} />);
    fireEvent.change(screen.getByLabelText("Age"), { target: { value: "17" } });
    expect(screen.queryByText("2,174 kcal")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("radio", { name: "Lose weight" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(loadProfile().age).toBe("17"));
    expect(loadProfile().nutritionGoals).toBeUndefined();
  });
  it("keeps an under-18 profile usable and explains adult-estimate eligibility", async () => {
    vi.useFakeTimers();
    try {
      render(<Profile initialProfile={{ ...profile, age: "17" }} />);
      fireEvent.click(
        screen.getByRole("button", { name: "Set nutrition goals" }),
      );
      fireEvent.change(screen.getByLabelText("Sex"), {
        target: { value: "male" },
      });
      fireEvent.change(screen.getByLabelText("Activity level"), {
        target: { value: "sedentary" },
      });
      expect(
        screen.getByText("Automatic calorie estimates start at age 18."),
      ).toBeVisible();
      expect(
        screen.queryByLabelText("Pregnant or breastfeeding"),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText("Uses the age, height, and weight in your profile."),
      ).not.toBeInTheDocument();
      act(() => vi.advanceTimersByTime(500));
      expect(fetchGoals).not.toHaveBeenCalled();
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
      });
      expect(loadProfile().age).toBe("17");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("issue #37 nutrition calculation failure boundaries", () => {
  it.each([
    { ok: false, status: 503, json: async () => ({}) },
    { ok: true, json: async () => ({}) },
    {
      ok: true,
      json: async () => ({ ...plan, survey: { ...survey, age: 22 } }),
    },
  ])(
    "rejects unavailable, malformed or mismatched estimates and retries",
    async (response) => {
      fetchGoals
        .mockResolvedValueOnce(response)
        .mockResolvedValue({ ok: true, json: async () => plan });
      openSurvey();
      completeSurvey();
      expect(
        await screen.findByText(
          "Couldn’t calculate your targets. Please try again.",
        ),
      ).toBeVisible();
      fireEvent.click(
        screen.getByRole("button", { name: "Retry calculation" }),
      );
      expect(await screen.findByText("2,174 kcal")).toBeVisible();
    },
  );
  it("retries custom targets and switches back to an estimate", async () => {
    const custom = {
      ...plan,
      mode: "custom",
      survey: null,
      method: "Custom targets",
    } as const;
    fetchGoals
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValue({ ok: true, json: async () => custom });
    render(<Profile initialProfile={{ ...profile, nutritionGoals: custom }} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply targets" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Retry calculation" }),
    );
    await waitFor(() => expect(fetchGoals).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Apply targets" }),
      ).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("radio", { name: "Get an estimate" }));
    expect(screen.getByLabelText("Sex")).toBeVisible();
  });
  it("prevents saving a profile with a blank name or outdated survey measurements", () => {
    const save = vi.fn();
    const view = render(
      <Profile initialProfile={{ ...profile, name: "  " }} onSave={save} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect(
      screen.getByText("Enter your name to save your profile."),
    ).toBeVisible();
    expect(save).not.toHaveBeenCalled();
    view.unmount();
    render(
      <Profile
        initialProfile={{ ...profile, height: "", nutritionGoals: plan }}
        onSave={save}
      />,
    );
    fireEvent.submit(
      screen.getByRole("button", { name: "Save profile" }).closest("form")!,
    );
    expect(
      screen.getByText("Wait for your targets to update before saving."),
    ).toBeVisible();
    expect(save).not.toHaveBeenCalled();
  });
});
