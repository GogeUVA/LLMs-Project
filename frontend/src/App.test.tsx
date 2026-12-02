import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import App from "./App";
import Profile from "./Profile";
import { emptyProfile } from "./profileStorage";
const user = { id: "fixture-user", email: "fixture@example.invalid" };
const account = {
  getSession: async () => user,
  getAccessToken: async () => "fixture-user-token",
  subscribe: () => () => {},
  signIn: vi.fn(),
  signUp: vi.fn(),
  signOut: vi.fn(),
  resendConfirmation: vi.fn(),
  requestPasswordReset: vi.fn(),
  updatePassword: vi.fn(),
  loadProfile: async () => ({ profile: emptyProfile, version: 1 }),
  saveProfile: vi.fn(),
};
const diary = {
  loadDay: async () => [],
  logFood: vi.fn(),
  updatePortion: vi.fn(),
  removeEntry: vi.fn(),
};
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "#home");
});

describe("issue #36 authenticated chat navigation", () => {
  it.each(["", "#home", "#chat"])(
    "marks Chat as current at %s",
    async (hash) => {
      window.history.replaceState(null, "", hash || window.location.pathname);
      render(<App account={account} diary={diary} />);
      const chat = await screen.findByRole("link", { name: "Chat" });
      expect(chat).toHaveAttribute("href", "#chat");
      expect(chat).toHaveAttribute("aria-current", "page");
      expect(
        screen.getByRole("link", { name: "Nutrition" }),
      ).not.toHaveAttribute("aria-current");
      expect(screen.getByRole("link", { name: "Profile" })).not.toHaveAttribute(
        "aria-current",
      );
    },
  );
  it.each(["#nutrition", "#profile", "#account"])(
    "returns from %s to meal chat using the top navigation",
    async (hash) => {
      window.history.replaceState(null, "", hash);
      render(<App account={account} diary={diary} />);
      const chat = await screen.findByRole("link", { name: "Chat" });
      expect(chat).not.toHaveAttribute("aria-current");
      fireEvent.click(chat);
      expect(
        await screen.findByRole("heading", {
          name: "Find a meal on Grounds",
          level: 1,
        }),
      ).toBeVisible();
      expect(chat).toHaveAttribute("aria-current", "page");
      expect(
        screen.getByRole("textbox", { name: "Describe your meal" }),
      ).toBeVisible();
    },
  );
});
describe("authenticated pages and legacy profile data", () => {
  it("issue #26 opens Nutrition from authenticated chat", async () => {
    render(<App account={account} diary={diary} />);
    fireEvent.click(await screen.findByRole("link", { name: "Nutrition" }));
    expect(
      await screen.findByRole("heading", { name: "Nutrition", level: 1 }),
    ).toBeVisible();
    expect(screen.getByLabelText("Diary date")).toBeVisible();
    expect(
      screen.queryByRole("textbox", { name: "Describe your meal" }),
    ).not.toBeInTheDocument();
  });
  it("opens Profile and returns to chat via the wordmark", async () => {
    render(<App account={account} diary={diary} />);
    expect(
      await screen.findByRole("heading", {
        name: "Find a meal on Grounds",
        level: 1,
      }),
    ).toBeVisible();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "Profile" }));
    expect(
      await screen.findByRole("heading", { name: "Your profile", level: 1 }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Dietary needs" }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("link", { name: "Hoos Eating" }));
    expect(
      await screen.findByRole("heading", {
        name: "Find a meal on Grounds",
        level: 1,
      }),
    ).toBeVisible();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
  });
  it("retains the profile component's browser-data compatibility for explicit imports", () => {
    const { unmount } = render(<Profile />);
    for (const [label, value] of Object.entries({
      Name: "Jordan Lee",
      Age: "21",
      "Height (inches)": "69",
      "Weight (lbs)": "155.5",
    }))
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Peanuts" }));
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect(screen.getByRole("status")).toHaveTextContent("Profile saved.");
    unmount();
    render(<Profile />);
    expect(screen.getByLabelText("Name")).toHaveValue("Jordan Lee");
    expect(screen.getByLabelText("Age")).toHaveValue(21);
    expect(screen.getByLabelText("Height (inches)")).toHaveValue(69);
    expect(screen.getByLabelText("Weight (lbs)")).toHaveValue(155.5);
    expect(screen.getByRole("checkbox", { name: "Peanuts" })).toBeChecked();
  });
  it("converts legacy metric measurements and removes the retired preset", () => {
    localStorage.setItem(
      "hoos-eating.profile.v1",
      JSON.stringify({
        name: "Jordan Lee",
        age: "21",
        height: "177.8",
        weight: "68.0388555",
        dietary: {
          allergies: [],
          restrictions: [],
          preferences: ["warm meal", "high protein"],
          dislikes: [],
        },
      }),
    );
    render(<Profile />);
    expect(screen.getByLabelText("Height (inches)")).toHaveValue(70);
    expect(screen.getByLabelText("Weight (lbs)")).toHaveValue(150);
    expect(
      screen.queryByRole("checkbox", { name: "Warm meal" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "What you like" }),
    ).not.toBeInTheDocument();
  });
});
