import { createContext, useContext } from "react";

export type ApiRequest = (
  url: string,
  options?: RequestInit,
) => Promise<Response>;
export class AuthenticationRequired extends Error {
  constructor() {
    super("Sign in to continue.");
  }
}
const missingSession: ApiRequest = async () => {
  throw new AuthenticationRequired();
};
export const ApiRequestContext = createContext<ApiRequest>(missingSession);
export const useApiRequest = () => useContext(ApiRequestContext);

export function createApiRequest({
  getAccessToken,
  isCurrent,
  onUnauthorized,
}: {
  getAccessToken: () => Promise<string>;
  isCurrent: () => boolean;
  onUnauthorized: () => void;
}): ApiRequest {
  function check(options?: RequestInit) {
    options?.signal?.throwIfAborted();
    if (!isCurrent()) throw new DOMException("Account changed", "AbortError");
  }
  return async (url, options) => {
    if (!url.startsWith("/api/")) throw new Error("Invalid API destination");
    check(options);
    let token: string;
    try {
      token = await getAccessToken();
    } catch {
      check(options);
      onUnauthorized();
      throw new AuthenticationRequired();
    }
    check(options);
    if (!token) {
      onUnauthorized();
      throw new AuthenticationRequired();
    }
    const headers = new Headers(options?.headers);
    headers.set("Authorization", `Bearer ${token}`);
    const response = await fetch(url, { ...options, headers });
    check(options);
    if (response.status === 401) {
      onUnauthorized();
      throw new AuthenticationRequired();
    }
    return response;
  };
}
