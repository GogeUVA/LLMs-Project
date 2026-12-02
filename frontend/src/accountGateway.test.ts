import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAccountGateway } from "./accountGateway";

const user = { id: "student-a", email: "student@example.test" };
const profile = {
  name: "Jordan",
  age: "21",
  height: "69",
  weight: "155",
  dietary: { allergies: [], restrictions: [], preferences: [], dislikes: [] },
};
let notify: (event: string, session: { user: typeof user } | null) => void;
const query = {
  select: vi.fn(),
  eq: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  maybeSingle: vi.fn(),
};
const client = {
  auth: { getSession: vi.fn(), getUser: vi.fn(), onAuthStateChange: vi.fn() },
  from: vi.fn(),
};

beforeEach(() => {
  Object.values(query).forEach((mock) =>
    mock.mockReset().mockReturnValue(query),
  );
  client.from.mockReset().mockReturnValue(query);
  client.auth.getSession
    .mockReset()
    .mockResolvedValue({ data: { session: { user } }, error: null });
  client.auth.getUser
    .mockReset()
    .mockResolvedValue({ data: { user }, error: null });
  client.auth.onAuthStateChange.mockReset().mockImplementation((listener) => {
    notify = listener;
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
  query.maybeSingle.mockResolvedValue({
    data: { profile, version: 3 },
    error: null,
  });
});

async function account() {
  const gateway = createAccountGateway(client as unknown as SupabaseClient);
  gateway.subscribe(() => {});
  await gateway.getSession();
  return gateway;
}

describe("issue #24 account data boundary", () => {
  it("loads only the authenticated user's profile and validates the record", async () => {
    const gateway = await account();
    expect(await gateway.loadProfile()).toEqual({ profile, version: 3 });
    expect(client.from).toHaveBeenCalledWith("student_profiles");
    expect(query.eq).toHaveBeenCalledWith("user_id", user.id);
  });

  it("rejects malformed remote profiles instead of displaying them", async () => {
    const gateway = await account();
    query.maybeSingle.mockResolvedValue({
      data: { profile: { name: "Incomplete" }, version: 1 },
      error: null,
    });
    await expect(gateway.loadProfile()).rejects.toMatchObject({
      code: "ACCOUNT_ERROR",
    });
  });

  it("uses the loaded version as an update condition", async () => {
    const gateway = await account();
    query.maybeSingle.mockResolvedValue({ data: { version: 4 }, error: null });
    expect(await gateway.saveProfile(profile, { expectedVersion: 3 })).toBe(4);
    expect(query.update).toHaveBeenCalledWith({ profile });
    expect(query.eq).toHaveBeenCalledWith("user_id", user.id);
    expect(query.eq).toHaveBeenCalledWith("version", 3);
  });

  it("reports a conflict when a stale update changes no row", async () => {
    const gateway = await account();
    query.maybeSingle.mockResolvedValue({ data: null, error: null });
    await expect(
      gateway.saveProfile(profile, { expectedVersion: 3 }),
    ).rejects.toMatchObject({ code: "PROFILE_CONFLICT" });
  });

  it("reports a conflict if an empty account was created on another device", async () => {
    const gateway = await account();
    query.maybeSingle.mockResolvedValue({
      data: null,
      error: { code: "23505", message: "private diagnostic" },
    });
    await expect(
      gateway.saveProfile(profile, { expectedVersion: null }),
    ).rejects.toMatchObject({ code: "PROFILE_CONFLICT" });
    expect(query.insert).toHaveBeenCalledWith({ user_id: user.id, profile });
  });

  it("stops a pending save if authentication switches to another user", async () => {
    const gateway = await account();
    let resolveUser!: (value: object) => void;
    client.auth.getUser.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveUser = resolve;
        }),
    );
    const saving = gateway.saveProfile(profile, { expectedVersion: 3 });
    notify("SIGNED_IN", { user: { ...user, id: "student-b" } });
    resolveUser({ data: { user: { ...user, id: "student-b" } }, error: null });
    await expect(saving).rejects.toMatchObject({ code: "SESSION_REQUIRED" });
    expect(client.from).not.toHaveBeenCalled();
  });

  it("issue #25 preserves saved nutrient goals when a remote profile is loaded", async () => {
    const gateway = await account();
    const nutritionGoals = {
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
    };
    query.maybeSingle.mockResolvedValue({
      data: { profile: { ...profile, nutritionGoals }, version: 4 },
      error: null,
    });
    expect(await gateway.loadProfile()).toEqual({
      profile: { ...profile, nutritionGoals },
      version: 4,
    });
  });

  it("issue #25 rejects malformed nutrient goals from remote storage", async () => {
    const gateway = await account();
    query.maybeSingle.mockResolvedValue({
      data: {
        profile: {
          ...profile,
          nutritionGoals: { targets: { calories_kcal: -1 } },
        },
        version: 4,
      },
      error: null,
    });
    await expect(gateway.loadProfile()).rejects.toMatchObject({
      code: "ACCOUNT_ERROR",
    });
  });
});

describe("issue #37 account provider failures", () => {
  it("handles missing sessions, safe failures and subscription cleanup", async () => {
    const gateway = await account();
    client.auth.getSession.mockResolvedValueOnce({
      data: { session: null },
      error: null,
    });
    expect(await gateway.getSession()).toBeNull();
    client.auth.getSession.mockResolvedValueOnce({
      data: {},
      error: { message: "private" },
    });
    await expect(gateway.getSession()).rejects.toMatchObject({
      code: "ACCOUNT_ERROR",
    });
    const listener = vi.fn();
    const unsubscribe = gateway.subscribe(listener);
    notify("PASSWORD_RECOVERY", { user });
    expect(listener).toHaveBeenCalledWith(user, "PASSWORD_RECOVERY");
    notify("SIGNED_OUT", null);
    expect(listener).toHaveBeenLastCalledWith(null, undefined);
    unsubscribe();
    expect(
      client.auth.onAuthStateChange.mock.results.at(-1)?.value.data.subscription
        .unsubscribe,
    ).toHaveBeenCalledOnce();
  });
  it("forwards authentication operations and hides provider diagnostics", async () => {
    const auth = Object.assign(client.auth, {
      signInWithPassword: vi.fn(),
      signUp: vi.fn(),
      signOut: vi.fn(),
      resetPasswordForEmail: vi.fn(),
      updateUser: vi.fn(),
    });
    const gateway = await account();
    const operations = [
      () => gateway.signIn("test@example.invalid", "fixture-password"),
      () => gateway.signUp("test@example.invalid", "fixture-password"),
      () => gateway.signOut(),
      () => gateway.requestPasswordReset("test@example.invalid"),
      () => gateway.updatePassword("new-fixture-password"),
    ];
    const mocks = [
      auth.signInWithPassword,
      auth.signUp,
      auth.signOut,
      auth.resetPasswordForEmail,
      auth.updateUser,
    ];
    for (let index = 0; index < operations.length; index++) {
      mocks[index].mockResolvedValue({ data: { session: {} }, error: null });
      const result = await operations[index]();
      if (index === 1)
        expect(result).toEqual({ needsEmailConfirmation: false });
      mocks[index].mockResolvedValueOnce({
        data: {},
        error: { message: "private diagnostic" },
      });
      await expect(operations[index]()).rejects.toMatchObject({
        message: "Account request failed",
        code: "ACCOUNT_ERROR",
      });
    }
    auth.signUp.mockResolvedValueOnce({ data: { session: null }, error: null });
    expect(
      await gateway.signUp("test@example.invalid", "fixture-password"),
    ).toEqual({ needsEmailConfirmation: true });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith(
      "test@example.invalid",
      { redirectTo: window.location.origin + "/#account" },
    );
  });
  it("rejects failed remote reads and non-conflict write errors", async () => {
    const gateway = await account();
    query.maybeSingle.mockResolvedValue({
      data: null,
      error: { message: "private" },
    });
    await expect(gateway.loadProfile()).rejects.toMatchObject({
      code: "ACCOUNT_ERROR",
    });
    await expect(
      gateway.saveProfile(profile, { expectedVersion: 3 }),
    ).rejects.toMatchObject({ code: "ACCOUNT_ERROR" });
    query.maybeSingle.mockResolvedValue({ data: null, error: null });
    expect(await gateway.loadProfile()).toBeNull();
    query.maybeSingle.mockResolvedValue({
      data: { version: 1.5 },
      error: null,
    });
    await expect(
      gateway.saveProfile(profile, { expectedVersion: 3 }),
    ).rejects.toMatchObject({ code: "ACCOUNT_ERROR" });
  });
});

it("issue #37 rejects non-string dietary values in a remote profile", async () => {
  const gateway = await account();
  query.maybeSingle.mockResolvedValue({
    data: {
      profile: {
        ...profile,
        dietary: { ...profile.dietary, allergies: [123] },
      },
      version: 1,
    },
    error: null,
  });
  await expect(gateway.loadProfile()).rejects.toMatchObject({
    code: "ACCOUNT_ERROR",
  });
});

it("issue #41 obtains the current token only for the active identity", async () => {
  const gateway = await account();
  client.auth.getSession.mockResolvedValueOnce({
    data: { session: { user, access_token: "fixture-token" } },
    error: null,
  });
  expect(await gateway.getAccessToken()).toBe("fixture-token");
  for (const session of [
    null,
    { user },
    { user: { ...user, id: "other" }, access_token: "other-token" },
  ]) {
    client.auth.getSession.mockResolvedValueOnce({
      data: { session },
      error: null,
    });
    await expect(gateway.getAccessToken()).rejects.toMatchObject({
      code: "SESSION_REQUIRED",
    });
  }
  notify("SIGNED_OUT", null);
  await expect(gateway.getAccessToken()).rejects.toMatchObject({
    code: "SESSION_REQUIRED",
  });
});

it("issue #41 rejects token lookup completed after an account switch", async () => {
  const gateway = await account();
  client.auth.getSession.mockImplementationOnce(async () => {
    notify("SIGNED_IN", { user: { ...user, id: "student-b" } });
    return {
      data: { session: { user, access_token: "old-token" } },
      error: null,
    };
  });
  await expect(gateway.getAccessToken()).rejects.toMatchObject({
    code: "SESSION_REQUIRED",
  });
});
