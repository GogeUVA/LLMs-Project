import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatSummary, ConversationGateway } from "./conversationGateway";
type Context = { id: string; version: number | null; chain: Promise<void> };
export function useConversationSync(
  owner: string | null,
  gateway: ConversationGateway | undefined,
  onLoad: (turns: unknown[]) => void,
) {
  const [summaries, setSummaries] = useState<ChatSummary[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const context = useRef<Context | null>(null);
  const active = useRef(true);
  const latest = useRef<{
    turns: unknown[];
    state: Record<string, unknown>;
    title: string;
  } | null>(null);
  const loadCallback = useRef(onLoad);
  useEffect(() => {
    loadCallback.current = onLoad;
  }, [onLoad]);
  const storageKey = owner ? `hoos-eating.chat-id.${owner}` : null;
  function fresh() {
    const value = {
      id: crypto.randomUUID(),
      version: null,
      chain: Promise.resolve(),
    };
    context.current = value;
    return value;
  }
  const remember = useCallback(
    (id: string | null) => {
      if (!storageKey) return;
      try {
        if (id) sessionStorage.setItem(storageKey, id);
        else sessionStorage.removeItem(storageKey);
      } catch {
        /* History still syncs when session storage is disabled. */
      }
    },
    [storageKey],
  );
  const load = useCallback(
    async (id: string) => {
      if (!gateway || !owner) return;
      const request: Context = { id, version: null, chain: Promise.resolve() };
      context.current = request;
      setLoading(true);
      setError("");
      try {
        const saved = await gateway.load(id);
        if (!active.current || context.current !== request) return;
        request.version = saved.version;
        loadCallback.current(saved.turns);
        remember(id);
        setOpen(false);
      } catch {
        if (active.current && context.current === request)
          setError(
            "Couldn’t load your chat. Your current messages are still here.",
          );
      } finally {
        if (active.current && context.current === request) setLoading(false);
      }
    },
    [gateway, owner, remember],
  );
  useEffect(() => {
    active.current = true;
    context.current = null;
    latest.current = null;
    if (!gateway || !owner)
      return () => {
        active.current = false;
      };
    let current = true;
    gateway
      .list()
      .then((rows) => {
        if (current) {
          setSummaries(rows);
          let id: string | null = null;
          try {
            id = storageKey ? sessionStorage.getItem(storageKey) : null;
          } catch {
            /* Use Recent chats instead. */
          }
          if (id && rows.some((row) => row.id === id)) void load(id);
        }
      })
      .catch(() => {
        if (current) setError("Couldn’t load recent chats.");
      });
    return () => {
      current = false;
      active.current = false;
      context.current = null;
    };
  }, [owner, gateway, storageKey, load]);
  function save(
    turns: unknown[],
    state: Record<string, unknown>,
    title: string,
  ) {
    if (!gateway || !owner || !turns.length) return;
    latest.current = { turns, state, title };
    const request = context.current;
    if (!request) {
      fresh();
      save(turns, state, title);
      return;
    }
    const values = {
      id: request.id,
      turns,
      state,
      title: title.trim().slice(0, 100) || "Meal search",
    };
    request.chain = request.chain.then(async () => {
      if (!active.current || context.current !== request) return;
      try {
        const saved = await gateway.save(values, request.version, owner);
        request.version = saved.version;
        if (active.current && context.current === request) {
          remember(saved.id);
          setError("");
          setSummaries((rows) =>
            [saved, ...rows.filter((row) => row.id !== saved.id)].slice(0, 20),
          );
        }
      } catch (error) {
        if (active.current && context.current === request)
          setError(
            (error as { code?: string }).code === "CHAT_CONFLICT"
              ? "This chat changed on another device. Open it from Recent chats to reload."
              : "Couldn’t save your chat. Your messages are still here.",
          );
      }
    });
  }
  return {
    summaries,
    error,
    loading,
    open,
    setOpen,
    load,
    save,
    retry() {
      const value = latest.current;
      if (value) save(value.turns, value.state, value.title);
    },
    reset() {
      fresh();
      latest.current = null;
      remember(null);
      setError("");
      setLoading(false);
      setOpen(false);
    },
  };
}
