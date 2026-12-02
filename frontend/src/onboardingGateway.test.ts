import { beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createOnboardingGateway } from "./onboardingGateway";

const user = { id: "b6bc8d63-ce1a-4bb4-80d8-a00ee5d7da01" };
const row = {
  user_id: user.id,
  status: "pending",
  step: "welcome",
  version: 1,
  tour_version: 1,
};
const query = {
  select: vi.fn(),
  eq: vi.fn(),
  update: vi.fn(),
  maybeSingle: vi.fn(),
};
const client = { auth: { getUser: vi.fn() }, from: vi.fn() };
beforeEach(() => {
  Object.values(query).forEach((mock) =>
    mock.mockReset().mockReturnValue(query),
  );
  client.from.mockReset().mockReturnValue(query);
  client.auth.getUser
    .mockReset()
    .mockResolvedValue({ data: { user }, error: null });
  query.maybeSingle.mockResolvedValue({ data: { ...row }, error: null });
});
const gateway = () =>
  createOnboardingGateway(client as unknown as SupabaseClient);

it("issue #42 loads only the verified user's durable onboarding row", async () => {
  expect(await gateway().load()).toEqual({
    status: "pending",
    step: "welcome",
    version: 1,
    tourVersion: 1,
  });
  expect(client.from).toHaveBeenCalledWith("user_onboarding");
  expect(query.eq).toHaveBeenCalledWith("user_id", user.id);
});
it("issue #42 does not infer new-user eligibility from a missing record", async () => {
  query.maybeSingle.mockResolvedValue({ data: null, error: null });
  expect(await gateway().load()).toBeNull();
});
it.each([null, { id: "not-a-uuid" }])(
  "issue #42 refuses missing or malformed verified identity %s",
  async (user) => {
    client.auth.getUser.mockResolvedValue({ data: { user }, error: null });
    await expect(gateway().load()).rejects.toMatchObject({
      code: "SESSION_REQUIRED",
    });
    expect(client.from).not.toHaveBeenCalled();
  },
);
it("issue #42 saves progress with owner and optimistic-version checks", async () => {
  query.maybeSingle.mockResolvedValue({
    data: { ...row, status: "in_progress", step: "profile", version: 2 },
    error: null,
  });
  expect(
    await gateway().save(
      { status: "in_progress", step: "profile" },
      { expectedVersion: 1 },
    ),
  ).toEqual({
    status: "in_progress",
    step: "profile",
    version: 2,
    tourVersion: 1,
  });
  expect(query.update).toHaveBeenCalledWith({
    status: "in_progress",
    step: "profile",
  });
  expect(query.eq).toHaveBeenCalledWith("user_id", row.user_id);
  expect(query.eq).toHaveBeenCalledWith("version", 1);
});
it("issue #42 rejects a stale save instead of resurrecting a dismissed tour", async () => {
  query.maybeSingle.mockResolvedValue({ data: null, error: null });
  await expect(
    gateway().save(
      { status: "in_progress", step: "profile" },
      { expectedVersion: 1 },
    ),
  ).rejects.toMatchObject({ code: "ONBOARDING_CONFLICT" });
});
it("issue #42 hides raw provider diagnostics on read and save failures", async () => {
  query.maybeSingle.mockResolvedValue({
    data: null,
    error: { message: "private database diagnostic" },
  });
  await expect(gateway().load()).rejects.toMatchObject({
    message: "Couldn’t load your tutorial.",
  });
  await expect(
    gateway().save(
      { status: "skipped", step: "welcome" },
      { expectedVersion: 1 },
    ),
  ).rejects.toMatchObject({ message: "Couldn’t save your tutorial." });
});
it.each([
  { ...row, status: "unknown" },
  { ...row, step: "unknown" },
  { ...row, version: 0 },
  { ...row, user_id: "another-user" },
])("issue #42 rejects malformed or foreign onboarding data", async (data) => {
  query.maybeSingle.mockResolvedValue({ data, error: null });
  await expect(gateway().load()).rejects.toMatchObject({
    code: "ONBOARDING_ERROR",
  });
});
