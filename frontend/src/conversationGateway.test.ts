import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, expect, it, vi } from "vitest";
import { createConversationGateway } from "./conversationGateway";
const owner = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const row = {
  id,
  user_id: owner,
  title: "Lunch",
  state: {},
  turns: [],
  version: 1,
  updated_at: "2026-12-02T12:00:00Z",
};
const query = {
  select: vi.fn(),
  eq: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  order: vi.fn(),
  limit: vi.fn(),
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
    .mockResolvedValue({ data: { user: { id: owner } }, error: null });
  query.maybeSingle.mockResolvedValue({ data: row, error: null });
  query.limit.mockResolvedValue({ data: [row], error: null });
});
const gateway = () =>
  createConversationGateway(client as unknown as SupabaseClient);
it("issue #44 scopes history reads to the verified account", async () => {
  expect(await gateway().list()).toEqual([
    expect.objectContaining({ id, title: "Lunch" }),
  ]);
  expect(query.eq).toHaveBeenCalledWith("user_id", owner);
  expect(await gateway().load(id)).toEqual(
    expect.objectContaining({ turns: [], version: 1 }),
  );
});
it("issue #44 binds inserts to the verified owner and protects updates with versions", async () => {
  await gateway().save({ id, title: "Lunch", state: {}, turns: [] }, null);
  expect(query.insert).toHaveBeenCalledWith({
    user_id: owner,
    id,
    title: "Lunch",
    state: {},
    turns: [],
  });
  await gateway().save({ id, title: "Lunch", state: {}, turns: [] }, 1);
  expect(query.eq).toHaveBeenCalledWith("version", 1);
  query.maybeSingle.mockResolvedValue({ data: null, error: null });
  await expect(
    gateway().save({ id, title: "Lunch", state: {}, turns: [] }, 1),
  ).rejects.toMatchObject({ code: "CHAT_CONFLICT" });
});
it("issue #44 clears a delayed read after an account change and hides provider diagnostics", async () => {
  client.auth.getUser
    .mockResolvedValueOnce({ data: { user: { id: owner } }, error: null })
    .mockResolvedValueOnce({ data: { user: { id } }, error: null });
  await expect(gateway().load(id)).rejects.toMatchObject({
    code: "SESSION_REQUIRED",
  });
  query.maybeSingle.mockResolvedValue({
    data: null,
    error: { message: "private database details" },
  });
  await expect(gateway().load(id)).rejects.toMatchObject({
    message: "Couldn’t load your chat.",
  });
});
it("issue #44 lists summaries without downloading every conversation body", async () => {
  query.limit.mockResolvedValue({
    data: [
      {
        id,
        user_id: owner,
        title: "Lunch",
        version: 1,
        updated_at: row.updated_at,
      },
    ],
    error: null,
  });
  expect(await gateway().list()).toHaveLength(1);
  expect(query.select).toHaveBeenCalledWith(
    "id,user_id,title,version,updated_at",
  );
});
it("issue #44 refuses a stale chat save after the active account changes", async () => {
  await expect(
    gateway().save({ id, title: "Lunch", state: {}, turns: [] }, null, id),
  ).rejects.toMatchObject({ code: "SESSION_REQUIRED" });
  expect(query.insert).not.toHaveBeenCalled();
});
it("issue #44 rejects malformed rows, missing sessions, invalid writes, and provider errors", async () => {
  query.limit.mockResolvedValue({ data: [{ ...row, title: "" }], error: null });
  await expect(gateway().list()).rejects.toMatchObject({ code: "CHAT_ERROR" });
  query.maybeSingle.mockResolvedValue({
    data: { ...row, turns: "invalid" },
    error: null,
  });
  await expect(gateway().load(id)).rejects.toMatchObject({
    code: "CHAT_ERROR",
  });
  client.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
  await expect(gateway().list()).rejects.toMatchObject({
    code: "SESSION_REQUIRED",
  });
  client.auth.getUser.mockResolvedValue({
    data: { user: { id: owner } },
    error: null,
  });
  await expect(
    gateway().save({ id, title: "", state: {}, turns: [] }, null),
  ).rejects.toMatchObject({ code: "CHAT_ERROR" });
  query.maybeSingle.mockResolvedValue({
    data: null,
    error: { message: "private" },
  });
  await expect(
    gateway().save({ id, title: "Lunch", state: {}, turns: [] }, 1),
  ).rejects.toMatchObject({ message: "Couldn’t save your chat." });
});
