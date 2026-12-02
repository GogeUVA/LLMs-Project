import type { SupabaseClient } from "@supabase/supabase-js";
export type ChatSummary = {
  id: string;
  title: string;
  version: number;
  updated_at: string;
};
export type SavedChat = ChatSummary & {
  turns: unknown[];
  state: Record<string, unknown>;
};
export type ChatWrite = Pick<SavedChat, "id" | "title" | "turns" | "state">;
export type ConversationGateway = {
  list(): Promise<ChatSummary[]>;
  load(id: string): Promise<SavedChat>;
  save(
    chat: ChatWrite,
    version: number | null,
    expectedOwner?: string,
  ): Promise<SavedChat>;
};
const columns = "id,user_id,title,turns,state,version,updated_at";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
function fail(message = "Couldn’t load your chat.", code = "CHAT_ERROR") {
  return Object.assign(new Error(message), { code });
}
function summary(value: unknown, owner: string): ChatSummary {
  const row = value as ChatSummary & { user_id: string };
  if (
    !row ||
    !uuid.test(row.id) ||
    row.user_id !== owner ||
    typeof row.title !== "string" ||
    !row.title.trim() ||
    row.title.length > 100 ||
    !Number.isSafeInteger(row.version) ||
    row.version < 1 ||
    typeof row.updated_at !== "string"
  )
    throw fail();
  return {
    id: row.id,
    title: row.title,
    version: row.version,
    updated_at: row.updated_at,
  };
}
function parse(value: unknown, owner: string): SavedChat {
  const row = value as SavedChat & { user_id: string };
  if (
    !row ||
    !uuid.test(row.id) ||
    row.user_id !== owner ||
    typeof row.title !== "string" ||
    !row.title.trim() ||
    row.title.length > 100 ||
    !Array.isArray(row.turns) ||
    row.turns.length > 20 ||
    !row.state ||
    typeof row.state !== "object" ||
    Array.isArray(row.state) ||
    !Number.isSafeInteger(row.version) ||
    row.version < 1 ||
    typeof row.updated_at !== "string"
  )
    throw fail();
  return {
    id: row.id,
    title: row.title,
    turns: row.turns,
    state: row.state,
    version: row.version,
    updated_at: row.updated_at,
  };
}
export function createConversationGateway(
  client: SupabaseClient,
): ConversationGateway {
  async function identity() {
    const { data, error } = await client.auth.getUser();
    if (error || !data.user || !uuid.test(data.user.id))
      throw fail("Sign in to continue.", "SESSION_REQUIRED");
    return data.user.id;
  }
  async function unchanged(owner: string) {
    if ((await identity()) !== owner)
      throw fail("Sign in to continue.", "SESSION_REQUIRED");
  }
  return {
    async list() {
      const owner = await identity();
      const { data, error } = await client
        .from("meal_conversations")
        .select("id,user_id,title,version,updated_at")
        .eq("user_id", owner)
        .order("updated_at", { ascending: false })
        .limit(20);
      if (error || !Array.isArray(data)) throw fail();
      await unchanged(owner);
      return data.map((row) => summary(row, owner));
    },
    async load(id) {
      if (!uuid.test(id)) throw fail();
      const owner = await identity();
      const { data, error } = await client
        .from("meal_conversations")
        .select(columns)
        .eq("user_id", owner)
        .eq("id", id)
        .maybeSingle();
      if (error || !data) throw fail();
      await unchanged(owner);
      return parse(data, owner);
    },
    async save(chat, version, expectedOwner) {
      if (
        !uuid.test(chat.id) ||
        !chat.title.trim() ||
        chat.title.length > 100 ||
        chat.turns.length > 20 ||
        (version !== null && (!Number.isSafeInteger(version) || version < 1))
      )
        throw fail("Couldn’t save your chat.");
      const owner = await identity();
      if (expectedOwner && owner !== expectedOwner)
        throw fail("Sign in to continue.", "SESSION_REQUIRED");
      const values = {
        user_id: owner,
        id: chat.id,
        title: chat.title,
        turns: chat.turns,
        state: chat.state,
      };
      let query;
      if (version === null)
        query = client.from("meal_conversations").insert(values);
      else
        query = client
          .from("meal_conversations")
          .update({ title: chat.title, turns: chat.turns, state: chat.state })
          .eq("user_id", owner)
          .eq("id", chat.id)
          .eq("version", version);
      const { data, error } = await query.select(columns).maybeSingle();
      if (error) throw fail("Couldn’t save your chat.");
      if (!data)
        throw fail("This chat changed on another device.", "CHAT_CONFLICT");
      await unchanged(owner);
      return parse(data, owner);
    },
  };
}
