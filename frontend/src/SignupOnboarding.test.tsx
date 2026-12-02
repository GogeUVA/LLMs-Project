import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";

const user = { id: "new-student", email: "new@example.invalid" };
const profile = {
  name: "",
  age: "",
  height: "",
  weight: "",
  dietary: { allergies: [], restrictions: [], preferences: [], dislikes: [] },
};
let notify: (user: typeof user | null) => void;
let record = { status: "pending", step: "welcome", version: 1, tourVersion: 1 };
const account = {
  getSession: vi.fn(),
  getAccessToken: vi.fn(),
  subscribe: vi.fn(),
  signIn: vi.fn(),
  signUp: vi.fn(),
  resendConfirmation: vi.fn(),
  signOut: vi.fn(),
  requestPasswordReset: vi.fn(),
  updatePassword: vi.fn(),
  loadProfile: vi.fn(),
  saveProfile: vi.fn(),
};
const onboarding = { load: vi.fn(), save: vi.fn() };
const diary = {
  loadDay: vi.fn(),
  logFood: vi.fn(),
  updatePortion: vi.fn(),
  removeEntry: vi.fn(),
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/#signup");
  Object.values(account).forEach((mock) => mock.mockReset());
  Object.values(onboarding).forEach((mock) => mock.mockReset());
  record = { status: "pending", step: "welcome", version: 1, tourVersion: 1 };
  account.subscribe.mockImplementation((callback) => {
    notify = callback;
    return vi.fn();
  });
  account.getSession.mockResolvedValue(null);
  account.getAccessToken.mockResolvedValue("fixture-token");
  account.loadProfile.mockResolvedValue({ profile, version: 1 });
  account.signUp.mockResolvedValue({ needsEmailConfirmation: true });
  account.signIn.mockImplementation(async () => notify(user));
  onboarding.load.mockImplementation(async () => ({ ...record }));
  onboarding.save.mockImplementation(async (update, options) => {
    if (options.expectedVersion !== record.version)
      throw Object.assign(new Error("Conflict"), {
        code: "ONBOARDING_CONFLICT",
      });
    record = { ...record, ...update, version: record.version + 1 };
    return { ...record };
  });
  diary.loadDay.mockResolvedValue([]);
});
function app() {
  return render(<App {...{ account, diary, onboarding }} />);
}
async function submitSignup() {
  await screen.findByRole("heading", { name: "Create account" });
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: user.email },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "fixture-password" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
}
async function signedIn() {
  account.getSession.mockResolvedValue(user);
  window.history.replaceState(null, "", "/#home");
  app();
  return screen.findByRole("dialog", { name: "Welcome to Hoos Eating" });
}

describe("issue #42 signup and confirmation handoff", () => {
  it("replaces the submitted form with a clear email-confirmation screen", async () => {
    app();
    await submitSignup();
    expect(
      await screen.findByRole("heading", { name: "Check your email" }),
    ).toBeVisible();
    expect(screen.getByText(user.email)).toBeVisible();
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Continue to sign in" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Use a different email" }),
    ).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("lets a confirmed student sign in and starts their saved pending tour", async () => {
    app();
    await submitSignup();
    fireEvent.click(
      await screen.findByRole("button", { name: "Continue to sign in" }),
    );
    expect(screen.getByLabelText("Email")).toHaveValue(user.email);
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "fixture-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(
      await screen.findByRole("dialog", { name: "Welcome to Hoos Eating" }),
    ).toBeVisible();
  });
  it("starts onboarding on the first restored session after an email confirmation return", async () => {
    window.history.replaceState(null, "", "/?auth=confirm#home");
    account.getSession.mockResolvedValue(user);
    app();
    expect(
      await screen.findByRole("dialog", { name: "Welcome to Hoos Eating" }),
    ).toBeVisible();
    expect(onboarding.load).toHaveBeenCalledOnce();
  });
  it("also starts onboarding when signup immediately supplies a session", async () => {
    account.signUp.mockImplementation(async () => {
      notify(user);
      return { needsEmailConfirmation: false };
    });
    app();
    await submitSignup();
    expect(
      await screen.findByRole("dialog", { name: "Welcome to Hoos Eating" }),
    ).toBeVisible();
  });
  it("handles failed confirmation resends safely without duplicate submissions", async () => {
    let reject!: (reason: Error) => void;
    account.resendConfirmation.mockImplementation(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    );
    app();
    await submitSignup();
    const resend = await screen.findByRole("button", { name: "Resend email" });
    fireEvent.click(resend);
    fireEvent.click(resend);
    expect(resend).toBeDisabled();
    expect(account.resendConfirmation).toHaveBeenCalledOnce();
    await act(async () => reject(new Error("private provider diagnostic")));
    expect(
      await screen.findByText(
        "Couldn’t resend the email. Please try again later.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByText("private provider diagnostic"),
    ).not.toBeInTheDocument();
  });
});

describe("issue #42 guided onboarding", () => {
  it("uses the actual profile, diary, and chat screens without requiring optional answers", async () => {
    const welcome = await signedIn();
    fireEvent.click(within(welcome).getByRole("button", { name: "Begin" }));
    expect(await screen.findByLabelText("Name")).toBeVisible();
    expect(screen.getByLabelText("Name")).toHaveValue("");
    const tour = () => screen.getByRole("region", { name: "Getting started" });
    fireEvent.click(within(tour()).getByRole("button", { name: "Next" }));
    expect(await screen.findByLabelText("Diary date")).toBeVisible();
    expect(account.saveProfile).not.toHaveBeenCalled();
    expect(diary.logFood).not.toHaveBeenCalled();
    fireEvent.click(within(tour()).getByRole("button", { name: "Back" }));
    expect(await screen.findByLabelText("Name")).toBeVisible();
    fireEvent.click(within(tour()).getByRole("button", { name: "Next" }));
    await screen.findByLabelText("Diary date");
    fireEvent.click(within(tour()).getByRole("button", { name: "Next" }));
    expect(await screen.findByLabelText("Describe your meal")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Find a vegetarian meal on Grounds" }),
    );
    expect(screen.getByLabelText("Describe your meal")).toHaveValue(
      "Find a vegetarian meal on Grounds",
    );
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    fireEvent.click(within(tour()).getByRole("button", { name: "Finish" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Getting started" }),
      ).not.toBeInTheDocument(),
    );
    expect(record.status).toBe("completed");
    expect(screen.getByLabelText("Describe your meal")).toBeVisible();
  });
  it.each(["Skip tutorial", "Close tutorial"])(
    "persists %s without blocking the app",
    async (action) => {
      const welcome = await signedIn();
      fireEvent.click(within(welcome).getByRole("button", { name: action }));
      await waitFor(() => expect(record.status).toBe("skipped"));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Chat", exact: true }),
      ).toBeVisible();
    },
  );
  it.each(["completed", "skipped", "not_required"])(
    "does not auto-start a %s tour even with an empty profile",
    async (status) => {
      record.status = status;
      window.history.replaceState(null, "", "/#profile");
      account.getSession.mockResolvedValue(user);
      app();
      await screen.findByLabelText("Name");
      await waitFor(() => expect(onboarding.load).toHaveBeenCalled());
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    },
  );
  it("resumes persisted progress when another browser signs in", async () => {
    record = {
      status: "in_progress",
      step: "nutrition",
      version: 4,
      tourVersion: 1,
    };
    account.getSession.mockResolvedValue(user);
    app();
    expect(await screen.findByLabelText("Diary date")).toBeVisible();
    expect(
      screen.getByRole("region", { name: "Getting started" }),
    ).toHaveTextContent("3 of 4");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("allows voluntary replay from Profile for an existing account", async () => {
    record.status = "not_required";
    account.getSession.mockResolvedValue(user);
    window.history.replaceState(null, "", "/#profile");
    app();
    fireEvent.click(
      await screen.findByRole("button", { name: "Restart tutorial" }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Welcome to Hoos Eating" }),
    ).toBeVisible();
    expect(record.status).toBe("pending");
  });
  it("does not display an old account's delayed onboarding read after sign-out", async () => {
    let resolve!: (value: typeof record) => void;
    onboarding.load.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    account.getSession.mockResolvedValue(user);
    app();
    await waitFor(() => expect(onboarding.load).toHaveBeenCalled());
    act(() => notify(null));
    await act(async () => resolve({ ...record }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

it("issue #42 leaves core features usable if onboarding progress cannot load", async () => {
  onboarding.load.mockRejectedValue(new Error("private failure"));
  account.getSession.mockResolvedValue(user);
  window.history.replaceState(null, "", "/#chat");
  app();
  expect(await screen.findByLabelText("Describe your meal")).toBeVisible();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.queryByText("private failure")).not.toBeInTheDocument();
});

it("issue #42 closes the tour locally when saving dismissal fails and offers retry", async () => {
  const welcome = await signedIn();
  onboarding.save.mockRejectedValue(new Error("private failure"));
  fireEvent.click(
    within(welcome).getByRole("button", { name: "Close tutorial" }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(
    await screen.findByRole("button", { name: "Retry saving tutorial" }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Chat", exact: true })).toBeVisible();
});

it("issue #42 handles an expired confirmation link without exposing raw callback errors", async () => {
  window.history.replaceState(
    null,
    "",
    "/?auth=confirm#error=access_denied&error_code=otp_expired&error_description=private-provider-diagnostic",
  );
  app();
  expect(
    await screen.findByRole("heading", { name: "Confirmation link expired" }),
  ).toBeVisible();
  expect(screen.getByLabelText("Email")).toBeVisible();
  expect(screen.getByRole("button", { name: "Resend email" })).toBeVisible();
  expect(
    screen.queryByText("private-provider-diagnostic"),
  ).not.toBeInTheDocument();
});
