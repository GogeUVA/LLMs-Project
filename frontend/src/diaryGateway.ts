import type { SupabaseClient } from "@supabase/supabase-js";
import {
  parseDiaryEntry,
  validDay,
  validatePortion,
  type DiaryEntry,
} from "./diaryNutrition";

export type DiaryGateway = {
  loadDay(day: string): Promise<unknown[]>;
  logFood(input: Omit<DiaryEntry, "version">): Promise<unknown>;
  updatePortion(
    id: string,
    servings: number,
    expectedVersion: number,
  ): Promise<unknown>;
  removeEntry(id: string, expectedVersion: number): Promise<void>;
};
function fail(code = "DIARY_ERROR") {
  return Object.assign(new Error("Diary request failed"), { code });
}
const columns = "id,day,meal,servings,version,food";
export function createDiaryGateway(client: SupabaseClient): DiaryGateway {
  async function userId() {
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) throw fail("SESSION_REQUIRED");
    return data.user.id;
  }
  async function checkIdentity(expected: string) {
    if ((await userId()) !== expected) throw fail("SESSION_REQUIRED");
  }
  function record(data: unknown) {
    const parsed = parseDiaryEntry(data);
    if (!parsed) throw fail();
    return parsed;
  }
  function editCheck(id: string, version: number) {
    if (
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id) ||
      !Number.isSafeInteger(version) ||
      version < 1
    )
      throw fail("DIARY_INVALID");
  }
  return {
    async loadDay(day) {
      if (!validDay(day)) throw fail("DIARY_INVALID");
      const owner = await userId();
      const { data, error } = await client
        .from("food_diary_entries")
        .select(columns)
        .eq("user_id", owner)
        .eq("day", day)
        .order("created_at");
      if (error || !Array.isArray(data)) throw fail();
      await checkIdentity(owner);
      const entries = data.map(record);
      if (entries.some((entry) => entry.day !== day)) throw fail();
      return entries;
    },
    async logFood(input) {
      const validated = parseDiaryEntry({ ...input, version: 1 });
      if (!validated) throw fail("DIARY_INVALID");
      const owner = await userId();
      const { version: _, ...snapshot } = validated;
      void _;
      const { data, error } = await client
        .from("food_diary_entries")
        .insert({ ...snapshot, user_id: owner })
        .select(columns)
        .maybeSingle();
      if (error)
        throw fail(error.code === "23505" ? "DIARY_DUPLICATE" : "DIARY_ERROR");
      await checkIdentity(owner);
      return record(data);
    },
    async updatePortion(id, servings, expectedVersion) {
      editCheck(id, expectedVersion);
      if (!validatePortion(servings)) throw fail("DIARY_INVALID");
      const owner = await userId();
      const { data, error } = await client
        .from("food_diary_entries")
        .update({ servings })
        .eq("user_id", owner)
        .eq("id", id)
        .eq("version", expectedVersion)
        .select(columns)
        .maybeSingle();
      if (error) throw fail();
      if (!data) throw fail("DIARY_CONFLICT");
      await checkIdentity(owner);
      return record(data);
    },
    async removeEntry(id, expectedVersion) {
      editCheck(id, expectedVersion);
      const owner = await userId();
      const { data, error } = await client
        .from("food_diary_entries")
        .delete()
        .eq("user_id", owner)
        .eq("id", id)
        .eq("version", expectedVersion)
        .select("id")
        .maybeSingle();
      if (error) throw fail();
      if (!data) throw fail("DIARY_CONFLICT");
      await checkIdentity(owner);
    },
  };
}
