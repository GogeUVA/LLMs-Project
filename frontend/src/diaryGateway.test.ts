import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createDiaryGateway } from "./diaryGateway";

const user = { id: "student-a" };
const entry = {
  id: "f412d29f-15e4-4d02-97a8-156b31450273",
  day: "2026-11-11",
  meal: "lunch",
  servings: 1,
  version: 1,
  food: {
    source: "campus",
    sourceId: "synthetic-meal",
    name: "Fixture bowl",
    serving: "1 bowl",
    nutrients: {
      calories_kcal: 400,
      protein_g: 30,
      carbs_g: 40,
      fat_g: 12,
      calcium_mg: null,
      iron_mg: null,
      potassium_mg: null,
      vitamin_d_mcg: null,
    },
  },
};
const query = {
  select: vi.fn(),
  eq: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  order: vi.fn(),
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
  query.order.mockResolvedValue({ data: [entry], error: null });
  query.maybeSingle.mockResolvedValue({ data: entry, error: null });
});
function gateway() {
  return createDiaryGateway(client as unknown as SupabaseClient);
}
describe("issue #26 synced diary boundary", () => {
  it("loads the selected day using the authenticated identity", async () => {
    expect(await gateway().loadDay(entry.day)).toEqual([entry]);
    expect(client.from).toHaveBeenCalledWith("food_diary_entries");
    expect(query.eq).toHaveBeenCalledWith("user_id", user.id);
    expect(query.eq).toHaveBeenCalledWith("day", entry.day);
  });
  it("logs an immutable food snapshot with a stable request ID", async () => {
    const input = {
      id: entry.id,
      day: entry.day,
      meal: entry.meal,
      servings: entry.servings,
      food: entry.food,
    };
    expect(await gateway().logFood(input)).toEqual(entry);
    expect(query.insert).toHaveBeenCalledWith({ ...input, user_id: user.id });
  });
  it("edits only the portion and conditions the update on the loaded version", async () => {
    query.maybeSingle.mockResolvedValue({
      data: { ...entry, servings: 0.5, version: 2 },
      error: null,
    });
    expect(await gateway().updatePortion(entry.id, 0.5, 1)).toMatchObject({
      servings: 0.5,
      version: 2,
    });
    expect(query.update).toHaveBeenCalledWith({ servings: 0.5 });
    expect(query.eq).toHaveBeenCalledWith("id", entry.id);
    expect(query.eq).toHaveBeenCalledWith("user_id", user.id);
    expect(query.eq).toHaveBeenCalledWith("version", 1);
  });
  it("deletes only the authenticated user's entry at the expected version", async () => {
    await gateway().removeEntry(entry.id, 1);
    expect(query.delete).toHaveBeenCalledOnce();
    expect(query.eq).toHaveBeenCalledWith("user_id", user.id);
    expect(query.eq).toHaveBeenCalledWith("id", entry.id);
    expect(query.eq).toHaveBeenCalledWith("version", 1);
  });
  it("reports a stale portion update instead of silently overwriting another device", async () => {
    query.maybeSingle.mockResolvedValue({ data: null, error: null });
    await expect(
      gateway().updatePortion(entry.id, 0.5, 1),
    ).rejects.toMatchObject({ code: "DIARY_CONFLICT" });
  });
  it("reports a stale delete instead of silently removing a newer entry", async () => {
    query.maybeSingle.mockResolvedValue({ data: null, error: null });
    await expect(gateway().removeEntry(entry.id, 1)).rejects.toMatchObject({
      code: "DIARY_CONFLICT",
    });
  });
  it("rejects unauthenticated access before issuing a database query", async () => {
    client.auth.getUser.mockResolvedValue({
      data: { user: null },
      error: null,
    });
    await expect(gateway().loadDay(entry.day)).rejects.toMatchObject({
      code: "SESSION_REQUIRED",
    });
    expect(client.from).not.toHaveBeenCalled();
  });
  it("rejects malformed remote nutrition rather than displaying incorrect totals", async () => {
    query.order.mockResolvedValue({
      data: [{ ...entry, servings: -1 }],
      error: null,
    });
    await expect(gateway().loadDay(entry.day)).rejects.toMatchObject({
      code: "DIARY_ERROR",
    });
  });
  it("does not leak database diagnostics through errors", async () => {
    query.order.mockResolvedValue({
      data: null,
      error: { message: "private diagnostic" },
    });
    await expect(gateway().loadDay(entry.day)).rejects.toMatchObject({
      code: "DIARY_ERROR",
    });
    await expect(gateway().loadDay(entry.day)).rejects.not.toThrow(
      "private diagnostic",
    );
  });
  it("rejects an invalid portion before writing", async () => {
    await expect(gateway().updatePortion(entry.id, 0, 1)).rejects.toMatchObject(
      { code: "DIARY_INVALID" },
    );
    expect(query.update).not.toHaveBeenCalled();
  });
  it("rejects invalid calendar dates before reading", async () => {
    await expect(gateway().loadDay("2026-02-30")).rejects.toMatchObject({
      code: "DIARY_INVALID",
    });
    expect(client.from).not.toHaveBeenCalled();
  });
});

describe("issue #37 diary identity and write boundaries", () => {
  it("rejects records from a different date", async () => {
    query.order.mockResolvedValue({
      data: [{ ...entry, day: "2026-11-10" }],
      error: null,
    });
    await expect(gateway().loadDay(entry.day)).rejects.toMatchObject({
      code: "DIARY_ERROR",
    });
  });
  it("rejects account changes during pending reads", async () => {
    client.auth.getUser
      .mockResolvedValueOnce({ data: { user }, error: null })
      .mockResolvedValueOnce({
        data: { user: { id: "other-student" } },
        error: null,
      });
    await expect(gateway().loadDay(entry.day)).rejects.toMatchObject({
      code: "SESSION_REQUIRED",
    });
  });
  it("validates IDs and versions before changing entries", async () => {
    await expect(gateway().removeEntry("invalid", 1)).rejects.toMatchObject({
      code: "DIARY_INVALID",
    });
    await expect(gateway().removeEntry(entry.id, 0)).rejects.toMatchObject({
      code: "DIARY_INVALID",
    });
    await expect(
      gateway().logFood({ ...entry, servings: -1 }),
    ).rejects.toMatchObject({ code: "DIARY_INVALID" });
    expect(client.from).not.toHaveBeenCalled();
  });
  it("reports duplicate logs and safe update/delete errors", async () => {
    query.maybeSingle.mockResolvedValue({
      data: null,
      error: { code: "23505", message: "private" },
    });
    await expect(gateway().logFood(entry)).rejects.toMatchObject({
      code: "DIARY_DUPLICATE",
    });
    await expect(gateway().updatePortion(entry.id, 1, 1)).rejects.toMatchObject(
      { code: "DIARY_ERROR" },
    );
    await expect(gateway().removeEntry(entry.id, 1)).rejects.toMatchObject({
      code: "DIARY_ERROR",
    });
  });
});
