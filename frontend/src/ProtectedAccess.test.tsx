import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import type { AccountUser } from "./accountGateway";

const user = {
  id: "b6bc8d63-ce1a-4bb4-80d8-a00ee5d7da01",
  email: "student@example.invalid",
};
const profile = {
  name: "Jordan",
  age: "21",
  height: "70",
  weight: "160",
  dietary: { allergies: [], restrictions: [], preferences: [], dislikes: [] },
};
let sessionChanged: (user: AccountUser | null) => void;
const account = {
  getSession: vi.fn(),
  getAccessToken: vi.fn(),
  subscribe: vi.fn(),
  signIn: vi.fn(),
  signUp: vi.fn(),
  signOut: vi.fn(),
  resendConfirmation: vi.fn(),
  requestPasswordReset: vi.fn(),
  updatePassword: vi.fn(),
  loadProfile: vi.fn(),
  saveProfile: vi.fn(),
};
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "#home");
  Object.values(account).forEach((mock) => mock.mockReset());
  account.getSession.mockResolvedValue(null);
  account.getAccessToken.mockResolvedValue("valid-fixture-user-token");
  account.subscribe.mockImplementation((listener) => {
    sessionChanged = listener;
    return vi.fn();
  });
  account.signIn.mockImplementation(async () => sessionChanged(user));
  account.signOut.mockImplementation(async () => sessionChanged(null));
  account.loadProfile.mockResolvedValue({ profile, version: 1 });
});
afterEach(() => vi.unstubAllGlobals());

describe("issue #41 authenticated navigation", () => {
  it("keeps the public landing page separate from meal chat", async () => {
    render(<App account={account} />);
    expect(await screen.findByRole("link", { name: "Sign in" })).toBeVisible();
    expect(
      screen.queryByRole("textbox", { name: "Describe your meal" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Profile" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Get Started for Free" }),
    ).toBeVisible();
  });
  it.each(["#profile", "#nutrition", "#chat"])(
    "protects a direct visit to %s",
    async (destination) => {
      window.history.replaceState(null, "", destination);
      render(<App account={account} />);
      expect(
        await screen.findByRole("heading", { name: "Sign in" }),
      ).toBeVisible();
      expect(screen.getByLabelText("Email")).toBeVisible();
      expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
      expect(screen.queryByLabelText("Diary date")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("textbox", { name: "Describe your meal" }),
      ).not.toBeInTheDocument();
      expect(account.loadProfile).not.toHaveBeenCalled();
    },
  );
  it("returns to the requested Nutrition page after signing in", async () => {
    window.history.replaceState(null, "", "#nutrition");
    const diary = {
      loadDay: vi.fn().mockResolvedValue([]),
      logFood: vi.fn(),
      updatePortion: vi.fn(),
      removeEntry: vi.fn(),
    };
    render(<App account={account} diary={diary} />);
    await screen.findByRole("heading", { name: "Sign in" });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: user.email },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "fixture-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByLabelText("Diary date")).toBeVisible();
    expect(account.signIn).toHaveBeenCalledWith(user.email, "fixture-password");
    await waitFor(() => expect(diary.loadDay).toHaveBeenCalledOnce());
  });
  it("removes private controls and redirects when the session expires", async () => {
    window.history.replaceState(null, "", "#profile");
    account.getSession.mockResolvedValue(user);
    render(<App account={account} />);
    expect(await screen.findByLabelText("Name")).toHaveValue("Jordan");
    act(() => sessionChanged(null));
    expect(
      await screen.findByRole("heading", { name: "Sign in" }),
    ).toBeVisible();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save profile" }),
    ).not.toBeInTheDocument();
  });
  it("retains recovery access without exposing protected app controls", async () => {
    window.history.replaceState(null, "", "#account");
    render(<App account={account} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Forgot password?" }),
    );
    expect(
      screen.getByRole("heading", { name: "Reset password" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("textbox", { name: "Describe your meal" }),
    ).not.toBeInTheDocument();
  });
});

it("issue #41 sends the current user token with core API requests", async () => {
  window.history.replaceState(null, "", "#chat");
  account.getSession.mockResolvedValue(user);
  const request = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      status: "ready",
      original_text: "Find lunch",
      constraints: { goal: "lunch" },
      clarifications: [],
      unsupported_details: [],
    }),
  });
  vi.stubGlobal("fetch", request);
  render(<App account={account} />);
  fireEvent.change(
    await screen.findByRole("textbox", { name: "Describe your meal" }),
    { target: { value: "Find lunch" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(request).toHaveBeenCalledOnce());
  expect(
    new Headers(request.mock.calls[0][1].headers).get("Authorization"),
  ).toBe("Bearer valid-fixture-user-token");
  await screen.findByText("Here’s what I have for your meal.");
});

it("issue #41 returns to sign-in when a core API rejects an expired token", async () => {
  window.history.replaceState(null, "", "#chat");
  account.getSession.mockResolvedValue(user);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 401 }));
  render(<App account={account} />);
  fireEvent.change(
    await screen.findByRole("textbox", { name: "Describe your meal" }),
    { target: { value: "Find lunch" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  expect(await screen.findByRole("heading", { name: "Sign in" })).toBeVisible();
  expect(
    screen.queryByRole("textbox", { name: "Describe your meal" }),
  ).not.toBeInTheDocument();
});

it("issue #41 opens sign-up directly from the public landing page", async () => {
  window.history.replaceState(null, "", "#signup");
  render(<App account={account} />);
  expect(
    await screen.findByRole("heading", { name: "Create account" }),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Create account" })).toBeVisible();
});

it("issue #41 restores the intended page when session storage is unavailable", async () => {
  const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("unavailable");
  });
  const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("unavailable");
  });
  try {
    window.history.replaceState(null, "", "#profile");
    render(<App account={account} />);
    await screen.findByRole("heading", { name: "Sign in" });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: user.email },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "fixture-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByLabelText("Name")).toBeVisible();
  } finally {
    get.mockRestore();
    set.mockRestore();
  }
});

it("issue #41 closes private UI even when expired-session cleanup fails", async () => {
  window.history.replaceState(null, "", "#home");
  account.getSession.mockResolvedValue(user);
  account.signOut.mockRejectedValue(new Error("private"));
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 401 }));
  render(<App account={account} />);
  fireEvent.change(
    await screen.findByRole("textbox", { name: "Describe your meal" }),
    { target: { value: "Find lunch" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  expect(await screen.findByRole("heading", { name: "Sign in" })).toBeVisible();
  expect(sessionStorage.getItem("hoos-eating.return-destination")).toBe(
    "#chat",
  );
  expect(screen.queryByText("private")).not.toBeInTheDocument();
});

it("issue #41 provides sign-in and signup actions in the public header", async () => {
  render(<App account={account} />);
  expect(await screen.findByRole("link", { name: "Sign in" })).toHaveAttribute(
    "href",
    "#account",
  );
  expect(screen.getByRole("link", { name: "Sign up" })).toHaveAttribute(
    "href",
    "#signup",
  );
});

it("issue #41 places sign-out inside Profile and keeps it out of the top navigation", async () => {
  window.history.replaceState(null, "", "#chat");
  account.getSession.mockResolvedValue(user);
  render(<App account={account} />);
  await screen.findByRole("textbox", { name: "Describe your meal" });
  expect(
    within(
      screen.getByRole("navigation", { name: "Main navigation" }),
    ).queryByRole("button", { name: "Sign out" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Sign out" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("link", { name: "Profile" }));
  await screen.findByLabelText("Name");
  const section = screen.getByRole("region", { name: "Account" });
  fireEvent.click(within(section).getByRole("button", { name: "Sign out" }));
  expect(
    await screen.findByRole("heading", {
      name: "Find meals for your day on Grounds.",
    }),
  ).toBeVisible();
  expect(account.signOut).toHaveBeenCalledOnce();
  expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
});
