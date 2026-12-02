import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { useConversationSync } from "./useConversationSync";
import type { ConversationGateway, SavedChat } from "./conversationGateway";
const owner = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const saved: SavedChat = {
  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  title: "Lunch",
  version: 1,
  updated_at: "2026-12-02T12:00:00Z",
  turns: [{ text: "Lunch" }],
  state: {},
};
function gateway() {
  return {
    list: vi.fn().mockResolvedValue([saved]),
    load: vi.fn().mockResolvedValue(saved),
    save: vi.fn().mockResolvedValue(saved),
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}
beforeEach(() => sessionStorage.clear());
afterEach(() => vi.restoreAllMocks());
it("issue #44 restores only an opaque active-chat ID and retries failed saves without losing messages", async () => {
  const g = gateway(),
    loaded = vi.fn();
  sessionStorage.setItem(`hoos-eating.chat-id.${owner}`, saved.id);
  const { result } = renderHook(() => useConversationSync(owner, g, loaded));
  await waitFor(() => expect(loaded).toHaveBeenCalledWith(saved.turns));
  g.save.mockRejectedValueOnce(new Error("private provider error"));
  act(() => result.current.save(saved.turns, {}, "Lunch"));
  await waitFor(() =>
    expect(result.current.error).toContain("messages are still here"),
  );
  act(() => result.current.retry());
  await waitFor(() => expect(result.current.error).toBe(""));
  expect(g.save).toHaveBeenLastCalledWith(
    expect.objectContaining({ turns: saved.turns }),
    1,
    owner,
  );
  expect(sessionStorage.getItem(`hoos-eating.chat-id.${owner}`)).toBe(saved.id);
  expect(sessionStorage.length).toBe(1);
  act(() => result.current.reset());
  expect(sessionStorage.getItem(`hoos-eating.chat-id.${owner}`)).toBeNull();
});
it("issue #44 serializes saves with the returned version and reports conflicts", async () => {
  const g = gateway();
  const first = deferred<SavedChat>();
  g.save
    .mockReturnValueOnce(first.promise)
    .mockRejectedValueOnce({ code: "CHAT_CONFLICT" });
  const { result } = renderHook(() => useConversationSync(owner, g, vi.fn()));
  await waitFor(() => expect(result.current.summaries).toHaveLength(1));
  act(() => {
    result.current.save([1], {}, "");
    result.current.save([1, 2], {}, "Lunch");
  });
  await waitFor(() => expect(g.save).toHaveBeenCalledTimes(1));
  await act(async () => first.resolve({ ...saved, version: 4 }));
  await waitFor(() => expect(result.current.error).toContain("another device"));
  expect(g.save.mock.calls[1][1]).toBe(4);
});
it("issue #44 discards delayed loads and queued writes after unmount", async () => {
  const g = gateway(),
    loaded = vi.fn(),
    pending = deferred<SavedChat>();
  g.load.mockReturnValue(pending.promise);
  const { result, unmount } = renderHook(() =>
    useConversationSync(owner, g, loaded),
  );
  await waitFor(() => expect(result.current.summaries).toHaveLength(1));
  act(() => {
    void result.current.load(saved.id);
    result.current.save([1], {}, "Lunch");
  });
  unmount();
  await act(async () => pending.resolve(saved));
  expect(loaded).not.toHaveBeenCalled();
  expect(g.save).not.toHaveBeenCalled();
});
it("issue #44 keeps current messages after a failed load and tolerates unavailable browser storage", async () => {
  const g = gateway();
  g.load.mockRejectedValue(new Error("private"));
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  const { result } = renderHook(() => useConversationSync(owner, g, vi.fn()));
  await waitFor(() => expect(result.current.summaries).toHaveLength(1));
  await act(async () => result.current.load(saved.id));
  expect(result.current.error).toContain("current messages are still here");
  act(() => result.current.save([1], {}, "Lunch"));
  await waitFor(() => expect(g.save).toHaveBeenCalled());
  await waitFor(() => expect(result.current.error).toBe(""));
});
it("issue #44 handles list failures and ignores save attempts without an account", async () => {
  const g = gateway();
  g.list.mockRejectedValue(new Error("private"));
  const { result, unmount } = renderHook(() =>
    useConversationSync(owner, g, vi.fn()),
  );
  await waitFor(() =>
    expect(result.current.error).toBe("Couldn’t load recent chats."),
  );
  unmount();
  const guest = renderHook(() => useConversationSync(null, undefined, vi.fn()));
  act(() => {
    guest.result.current.save([1], {}, "Lunch");
    guest.result.current.retry();
    void guest.result.current.load(saved.id);
  });
  expect(g.save).not.toHaveBeenCalled();
});
