import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useOnboarding } from "./useOnboarding";
const initial = {
  status: "pending" as const,
  step: "welcome" as const,
  version: 1,
  tourVersion: 1,
};
it("issue #42 isolates a new account's writes from a previous account's pending save", async () => {
  let finish!: (value: object) => void;
  const gateway = {
    load: vi.fn().mockResolvedValue(initial),
    save: vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValue({
        ...initial,
        status: "in_progress",
        step: "profile",
        version: 2,
      }),
  };
  const { result, rerender } = renderHook(
    ({ owner }) => useOnboarding(owner, gateway),
    { initialProps: { owner: "A" } },
  );
  await waitFor(() => expect(result.current.record).not.toBeNull());
  act(() => {
    void result.current.save({ status: "in_progress", step: "profile" });
  });
  rerender({ owner: "B" });
  await waitFor(() => expect(result.current.record).not.toBeNull());
  await act(async () => {
    await result.current.save({ status: "in_progress", step: "profile" });
  });
  expect(gateway.save).toHaveBeenCalledTimes(2);
  await act(async () =>
    finish({ ...initial, status: "completed", step: "chat", version: 2 }),
  );
  expect(result.current.record?.step).toBe("profile");
  expect(result.current.busy).toBe(false);
});
it("issue #42 queues a dismissal behind a pending step save using the new version", async () => {
  let finish!: (value: object) => void;
  const gateway = {
    load: vi.fn().mockResolvedValue(initial),
    save: vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValue({
        ...initial,
        status: "skipped",
        step: "welcome",
        version: 3,
      }),
  };
  const { result } = renderHook(() => useOnboarding("A", gateway));
  await waitFor(() => expect(result.current.record).not.toBeNull());
  act(() => {
    void result.current.save({ status: "in_progress", step: "profile" });
  });
  act(() => result.current.dismiss());
  expect(result.current.active).toBe(false);
  await act(async () =>
    finish({ ...initial, status: "in_progress", step: "profile", version: 2 }),
  );
  await waitFor(() => expect(gateway.save).toHaveBeenCalledTimes(2));
  expect(gateway.save).toHaveBeenLastCalledWith(
    { status: "skipped", step: "welcome" },
    { expectedVersion: 2 },
  );
});
it("issue #42 reloads a completed remote tour after a stale-save conflict", async () => {
  const gateway = {
    load: vi
      .fn()
      .mockResolvedValueOnce(initial)
      .mockResolvedValue({
        ...initial,
        status: "completed",
        step: "chat",
        version: 3,
      }),
    save: vi.fn().mockRejectedValue({ code: "ONBOARDING_CONFLICT" }),
  };
  const { result } = renderHook(() => useOnboarding("A", gateway));
  await waitFor(() => expect(result.current.record).not.toBeNull());
  await act(async () =>
    result.current.save({ status: "in_progress", step: "profile" }),
  );
  expect(result.current.record?.status).toBe("completed");
  expect(result.current.active).toBe(false);
});
it("issue #42 retries a failed conflict refresh without blocking the app", async () => {
  const gateway = {
    load: vi
      .fn()
      .mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(new Error("private"))
      .mockResolvedValue({
        ...initial,
        status: "completed",
        step: "chat",
        version: 3,
      }),
    save: vi.fn().mockRejectedValue({ code: "ONBOARDING_CONFLICT" }),
  };
  const { result } = renderHook(() => useOnboarding("A", gateway));
  await waitFor(() => expect(result.current.record).not.toBeNull());
  await act(async () =>
    result.current.save({ status: "in_progress", step: "profile" }),
  );
  expect(result.current.error).toBe("Couldn’t load your tutorial.");
  act(() => result.current.retry());
  await waitFor(() => expect(result.current.record?.status).toBe("completed"));
});
it("issue #42 retries an unsaved dismissal and ignores actions without a loaded record", async () => {
  const gateway = {
    load: vi.fn().mockResolvedValue(initial),
    save: vi
      .fn()
      .mockRejectedValueOnce(new Error("private"))
      .mockResolvedValue({ ...initial, status: "skipped", version: 2 }),
  };
  const { result } = renderHook(() => useOnboarding("A", gateway));
  act(() => result.current.dismiss());
  await act(async () =>
    result.current.save({ status: "skipped", step: "welcome" }),
  );
  expect(gateway.save).not.toHaveBeenCalled();
  await waitFor(() => expect(result.current.record).not.toBeNull());
  act(() => result.current.dismiss());
  await waitFor(() =>
    expect(result.current.error).toBe("Couldn’t save your tutorial."),
  );
  act(() => result.current.retry());
  await waitFor(() => expect(result.current.record?.status).toBe("skipped"));
});
