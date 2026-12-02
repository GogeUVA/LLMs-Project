import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { storageKey } from "./profileStorage";

type User = { id: string; email: string };
type AuthEvent = "PASSWORD_RECOVERY";
const user: User = { id: "student-a", email: "student@example.test" };
const profile = {
  name: "Jordan",
  age: "21",
  height: "69",
  weight: "155",
  dietary: {
    allergies: ["peanut"],
    restrictions: ["vegan"],
    preferences: [],
    dislikes: [],
  },
};

let onSession: (user: User | null, event?: AuthEvent) => void;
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

function openAccount() {
  window.history.replaceState(null, "", "#account");
  return render(<App account={account} />);
}

function enterCredentials(password = "example-test-password") {
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: user.email },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: password },
  });
}

async function openProfile() {
  window.history.replaceState(null, "", "#profile");
  account.getSession.mockResolvedValue(user);
  render(<App account={account} />);
  await waitFor(() => expect(account.loadProfile).toHaveBeenCalled());
}

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "#home");
  Object.values(account).forEach((mock) => mock.mockReset());
  onSession = () => {};
  account.getSession.mockResolvedValue(null);
  account.getAccessToken.mockResolvedValue("fixture-user-token");
  account.subscribe.mockImplementation((listener) => {
    onSession = listener;
    return vi.fn();
  });
  account.signIn.mockImplementation(async () => {
    onSession(user);
  });
  account.signOut.mockImplementation(async () => {
    onSession(null);
  });
  account.signUp.mockResolvedValue({ needsEmailConfirmation: true });
  account.requestPasswordReset.mockResolvedValue(undefined);
  account.updatePassword.mockResolvedValue(undefined);
  account.loadProfile.mockResolvedValue({ profile, version: 3 });
  account.saveProfile.mockResolvedValue(4);
});

afterEach(() => {
  localStorage.clear();
});

describe("issue #24 accounts and synced profiles", () => {
  it("signs in and loads the account profile instead of a guest profile", async () => {
    localStorage.setItem(
      storageKey,
      JSON.stringify({ ...profile, name: "Guest", units: "imperial" }),
    );
    openAccount();
    expect(
      await screen.findByRole("heading", { name: "Sign in" }),
    ).toBeVisible();
    enterCredentials();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() =>
      expect(account.signIn).toHaveBeenCalledWith(
        user.email,
        "example-test-password",
      ),
    );
    expect(await screen.findByLabelText("Name")).toHaveValue("Jordan");
    expect(screen.getByRole("checkbox", { name: "Peanuts" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Vegan" })).toBeChecked();
    expect(
      screen.queryByRole("button", { name: "Import browser profile" }),
    ).not.toBeInTheDocument();
  });

  it("does not send empty credentials to the provider", async () => {
    openAccount();
    const submit = await screen.findByRole("button", { name: "Sign in" });
    fireEvent.click(submit);
    expect(account.signIn).not.toHaveBeenCalled();
  });

  it("keeps the sign-in form usable and hides provider diagnostics on failure", async () => {
    account.signIn.mockRejectedValue(new Error("private provider diagnostic"));
    openAccount();
    await screen.findByRole("heading", { name: "Sign in" });
    enterCredentials();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(
      await screen.findByText(
        "Couldn’t sign in. Check your email and password.",
      ),
    ).toBeVisible();
    expect(screen.getByLabelText("Email")).toHaveValue(user.email);
    expect(
      screen.queryByText("private provider diagnostic"),
    ).not.toBeInTheDocument();
  });

  it("prevents repeated sign-in submissions while a request is pending", async () => {
    let finish!: () => void;
    account.signIn.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    openAccount();
    await screen.findByRole("heading", { name: "Sign in" });
    enterCredentials();
    const submit = screen.getByRole("button", { name: "Sign in" });
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(submit).toBeDisabled();
    expect(account.signIn).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish();
    });
  });

  it("supports sign-up and explains when email confirmation is needed", async () => {
    openAccount();
    fireEvent.click(
      await screen.findByRole("button", { name: "Create account" }),
    );
    enterCredentials();
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(
      await screen.findByRole("heading", { name: "Check your email" }),
    ).toBeVisible();
    expect(account.signUp).toHaveBeenCalledWith(
      user.email,
      "example-test-password",
    );
  });

  it("requests password recovery without revealing whether an email has an account", async () => {
    openAccount();
    fireEvent.click(
      await screen.findByRole("button", { name: "Forgot password?" }),
    );
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: user.email },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(
      await screen.findByText(
        "If an account exists for that email, you’ll receive a reset link.",
      ),
    ).toBeVisible();
    expect(account.requestPasswordReset).toHaveBeenCalledWith(user.email);
  });

  it("lets a recovered session set a new password", async () => {
    openAccount();
    await screen.findByRole("heading", { name: "Sign in" });
    act(() => onSession(user, "PASSWORD_RECOVERY"));
    const password = await screen.findByLabelText("New password");
    fireEvent.change(password, { target: { value: "new-example-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect(await screen.findByText("Password updated.")).toBeVisible();
    expect(account.updatePassword).toHaveBeenCalledWith("new-example-password");
  });

  it("saves edited personal and dietary details with the loaded version", async () => {
    await openProfile();
    await waitFor(() =>
      expect(screen.getByLabelText("Name")).toHaveValue("Jordan"),
    );
    fireEvent.change(screen.getByLabelText("Weight (lbs)"), {
      target: { value: "157" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() =>
      expect(account.saveProfile).toHaveBeenCalledWith(
        { ...profile, weight: "157" },
        { expectedVersion: 3 },
      ),
    );
    expect(await screen.findByText("Profile saved.")).toBeVisible();
  });

  it("keeps edits after a failed save and offers another save", async () => {
    account.saveProfile.mockRejectedValue(new Error("private database detail"));
    await openProfile();
    await waitFor(() =>
      expect(screen.getByLabelText("Name")).toHaveValue("Jordan"),
    );
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Edited name" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect(
      await screen.findByText(
        "Couldn’t save your profile. Your edits are still here.",
      ),
    ).toBeVisible();
    expect(screen.getByLabelText("Name")).toHaveValue("Edited name");
    expect(screen.getByRole("button", { name: "Save profile" })).toBeEnabled();
    expect(
      screen.queryByText("private database detail"),
    ).not.toBeInTheDocument();
  });

  it("offers explicit import into an empty account without silently uploading browser data", async () => {
    account.loadProfile.mockResolvedValue(null);
    localStorage.setItem(
      storageKey,
      JSON.stringify({ ...profile, units: "imperial" }),
    );
    await openProfile();
    const importProfile = await screen.findByRole("button", {
      name: "Import browser profile",
    });
    expect(account.saveProfile).not.toHaveBeenCalled();
    fireEvent.click(importProfile);
    await waitFor(() =>
      expect(account.saveProfile).toHaveBeenCalledWith(profile, {
        expectedVersion: null,
      }),
    );
    expect(await screen.findByLabelText("Name")).toHaveValue("Jordan");
  });

  it("prevents a late profile read from revealing the previous user's data after sign-out", async () => {
    let finish!: (value: { profile: typeof profile; version: number }) => void;
    account.loadProfile.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await openProfile();
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(account.signOut).toHaveBeenCalledOnce());
    await act(async () => {
      finish({ profile, version: 3 });
    });
    expect(screen.queryByDisplayValue("Jordan")).not.toBeInTheDocument();
  });

  it("refreshes the profile when the signed-in account changes", async () => {
    await openProfile();
    await waitFor(() =>
      expect(screen.getByLabelText("Name")).toHaveValue("Jordan"),
    );
    account.loadProfile.mockResolvedValue({
      profile: { ...profile, name: "Second student" },
      version: 1,
    });
    act(() => onSession({ id: "student-b", email: "second@example.test" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Name")).toHaveValue("Second student"),
    );
    expect(screen.queryByDisplayValue("Jordan")).not.toBeInTheDocument();
  });

  it("shows a loading state and prevents saving before the account profile arrives", async () => {
    let finish!: (value: { profile: typeof profile; version: number }) => void;
    account.loadProfile.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await openProfile();
    expect(await screen.findByText("Loading your profile…")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Save profile" }),
    ).not.toBeInTheDocument();
    await act(async () => {
      finish({ profile, version: 3 });
    });
    expect(screen.getByLabelText("Name")).toHaveValue("Jordan");
  });

  it("preserves edits and explains a concurrent save conflict", async () => {
    account.saveProfile.mockRejectedValue(
      Object.assign(new Error("private database detail"), {
        code: "PROFILE_CONFLICT",
      }),
    );
    await openProfile();
    await waitFor(() =>
      expect(screen.getByLabelText("Name")).toHaveValue("Jordan"),
    );
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Unsaved name" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect(
      await screen.findByText(
        "Your profile changed on another device. Reload it before saving.",
      ),
    ).toBeVisible();
    expect(screen.getByLabelText("Name")).toHaveValue("Unsaved name");
    const reload = screen.getByRole("button", { name: "Reload profile" });
    account.loadProfile.mockResolvedValue({
      profile: { ...profile, name: "Newer name" },
      version: 4,
    });
    fireEvent.click(reload);
    await waitFor(() =>
      expect(screen.getByLabelText("Name")).toHaveValue("Newer name"),
    );
    expect(
      screen.queryByText("private database detail"),
    ).not.toBeInTheDocument();
  });

  it("shows a recoverable load error without uploading a guest profile", async () => {
    account.loadProfile.mockRejectedValueOnce(
      new Error("private database detail"),
    );
    await openProfile();
    expect(
      await screen.findByText("Couldn’t load your profile."),
    ).toBeVisible();
    expect(account.saveProfile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Reload profile" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Name")).toHaveValue("Jordan"),
    );
    expect(
      screen.queryByText("private database detail"),
    ).not.toBeInTheDocument();
  });
});

describe("issue #37 account recovery and safe failures", () => {
  it("restores a public landing page when session restoration fails", async () => {
    account.getSession.mockRejectedValue(new Error("private diagnostic"));
    render(<App account={account} />);
    expect(
      await screen.findByText(
        "Couldn’t restore your account session. Please sign in again.",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", {
        name: "Find meals for your day on Grounds.",
      }),
    ).toBeVisible();
  });
  it("shows a safe sign-out error without clearing the signed-in profile", async () => {
    account.signOut.mockRejectedValue(new Error("private diagnostic"));
    await openProfile();
    await screen.findByLabelText("Name");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(
      await screen.findByText("Couldn’t sign out. Please try again."),
    ).toBeVisible();
    expect(screen.getByLabelText("Name")).toHaveValue("Jordan");
  });
  it("keeps the browser profile when an explicit import fails", async () => {
    account.loadProfile.mockResolvedValue(null);
    account.saveProfile.mockRejectedValue(new Error("private diagnostic"));
    localStorage.setItem(
      storageKey,
      JSON.stringify({ ...profile, units: "imperial" }),
    );
    await openProfile();
    fireEvent.click(
      await screen.findByRole("button", { name: "Import browser profile" }),
    );
    expect(
      await screen.findByText(
        "Couldn’t import your profile. Please try again.",
      ),
    ).toBeVisible();
    expect(JSON.parse(localStorage.getItem(storageKey)!)).toMatchObject({
      name: "Jordan",
    });
  });
  it("allows recovery completion and return to the profile", async () => {
    openAccount();
    await screen.findByRole("heading", { name: "Sign in" });
    act(() => onSession(user, "PASSWORD_RECOVERY"));
    fireEvent.change(await screen.findByLabelText("New password"), {
      target: { value: "fixture-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Continue to profile" }),
    );
    expect(await screen.findByLabelText("Name")).toHaveValue("Jordan");
  });
  it("supports mode switching and displays safe sign-up failures", async () => {
    account.signUp.mockRejectedValue(new Error("private"));
    openAccount();
    fireEvent.click(
      await screen.findByRole("button", { name: "Create account" }),
    );
    enterCredentials();
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(
      await screen.findByText(
        "Couldn’t complete that request. Please try again.",
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Back to sign in" }));
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeVisible();
    expect(screen.getByLabelText("Password")).toHaveValue("");
  });
  it("creates an immediately usable account when confirmation is not required", async () => {
    account.signUp.mockImplementation(async () => {
      onSession(user);
      return { needsEmailConfirmation: false };
    });
    openAccount();
    fireEvent.click(
      await screen.findByRole("button", { name: "Create account" }),
    );
    enterCredentials();
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByLabelText("Name")).toHaveValue("Jordan");
  });
  it("opens profile editing from the diary goals action", async () => {
    account.getSession.mockResolvedValue(user);
    window.history.replaceState(null, "", "#nutrition");
    render(
      <App
        account={account}
        diary={{
          loadDay: async () => [],
          logFood: vi.fn(),
          updatePortion: vi.fn(),
          removeEntry: vi.fn(),
        }}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Set goals" }));
    expect(await screen.findByLabelText("Name")).toHaveValue("Jordan");
  });
});

it("issue #37 opens and closes logging for an authenticated chat recommendation", async () => {
  const meal = {
    id: "fixture-meal",
    name: "Fixture meal",
    location: "Fixture dining",
    serving_size: { amount: 1, unit: "bowl" },
    nutrition: { calories_kcal: 400 },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        status: "recommended",
        meal,
        explanation: "Fixture recommendation",
      }),
    }),
  );
  account.getSession.mockResolvedValue(user);
  render(
    <App
      account={account}
      diary={{
        loadDay: vi.fn(),
        logFood: vi.fn(),
        updatePortion: vi.fn(),
        removeEntry: vi.fn(),
      }}
    />,
  );
  await screen.findByRole("heading", { name: "Find a meal on Grounds" });
  fireEvent.change(
    screen.getByRole("textbox", { name: "Describe your meal" }),
    { target: { value: "lunch" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  fireEvent.click(await screen.findByRole("button", { name: "Log meal" }));
  expect(screen.getByRole("dialog", { name: "Log meal" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  vi.unstubAllGlobals();
});

it("issue #42 can reveal a password without changing it and conceals it when switching forms", async () => {
  openAccount();
  const password = await screen.findByLabelText("Password");
  fireEvent.change(password, { target: { value: "private-test-password" } });
  expect(password).toHaveAttribute("type", "password");
  fireEvent.click(screen.getByRole("button", { name: "Show password" }));
  expect(password).toHaveAttribute("type", "text");
  expect(password).toHaveValue("private-test-password");
  fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
  expect(password).toHaveAttribute("type", "password");
  fireEvent.click(screen.getByRole("button", { name: "Show password" }));
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  expect(screen.getByLabelText("Password")).toHaveAttribute("type", "password");
  expect(screen.getByLabelText("Password")).toHaveValue("");
});
