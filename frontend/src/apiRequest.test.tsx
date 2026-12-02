import { renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  AuthenticationRequired,
  createApiRequest,
  useApiRequest,
} from "./apiRequest";

afterEach(() => vi.unstubAllGlobals());

it("issue #41 refuses requests outside an authenticated provider", async () => {
  const { result } = renderHook(() => useApiRequest());
  await expect(result.current("/api/foods/search")).rejects.toBeInstanceOf(
    AuthenticationRequired,
  );
});

it("issue #41 attaches the current bearer while preserving request headers", async () => {
  const response = new Response(null, { status: 503 });
  const fetch = vi.fn().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetch);
  const onUnauthorized = vi.fn();
  const request = createApiRequest({
    getAccessToken: async () => "fixture-token",
    isCurrent: () => true,
    onUnauthorized,
  });
  expect(
    await request("/api/foods/search", {
      headers: { Accept: "application/json" },
    }),
  ).toBe(response);
  const headers = fetch.mock.calls[0][1].headers as Headers;
  expect(headers.get("Authorization")).toBe("Bearer fixture-token");
  expect(headers.get("Accept")).toBe("application/json");
  expect(onUnauthorized).not.toHaveBeenCalled();
});

it("issue #41 never forwards credentials to an external destination", async () => {
  const getAccessToken = vi.fn();
  const request = createApiRequest({
    getAccessToken,
    isCurrent: () => true,
    onUnauthorized: vi.fn(),
  });
  for (const url of [
    "https://example.invalid/api/foods",
    "//example.invalid/api/foods",
    "/account",
  ]) {
    await expect(request(url)).rejects.toThrow("Invalid API destination");
  }
  expect(getAccessToken).not.toHaveBeenCalled();
});

it.each(["missing", "failed", "rejected"])(
  "issue #41 invalidates a %s session",
  async (mode) => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 401 })),
    );
    const onUnauthorized = vi.fn();
    const request = createApiRequest({
      getAccessToken: async () => {
        if (mode === "failed") throw new Error("private");
        return mode === "missing" ? "" : "fixture-token";
      },
      isCurrent: () => true,
      onUnauthorized,
    });
    await expect(request("/api/foods/search")).rejects.toThrow(
      "Sign in to continue.",
    );
    expect(onUnauthorized).toHaveBeenCalledOnce();
  },
);

it("issue #41 aborts stale requests without signing out a new account", async () => {
  let current = true;
  const onUnauthorized = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(async () => {
      current = false;
      return new Response(null, { status: 401 });
    }),
  );
  const request = createApiRequest({
    getAccessToken: async () => "fixture-token",
    isCurrent: () => current,
    onUnauthorized,
  });
  await expect(request("/api/foods/search")).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(onUnauthorized).not.toHaveBeenCalled();
  const signal = AbortSignal.abort();
  await expect(request("/api/foods/search", { signal })).rejects.toMatchObject({
    name: "AbortError",
  });
});
