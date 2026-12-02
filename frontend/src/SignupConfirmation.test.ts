import { beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAccountGateway } from "./accountGateway";

const client = { auth: { signUp: vi.fn(), resend: vi.fn() } };
beforeEach(() => {
  client.auth.signUp
    .mockReset()
    .mockResolvedValue({ data: { session: null }, error: null });
  client.auth.resend.mockReset().mockResolvedValue({ data: {}, error: null });
});
it("issue #42 sends confirmation returns to a callback that survives auth URL fragments", async () => {
  const gateway = createAccountGateway(client as unknown as SupabaseClient);
  expect(
    await gateway.signUp("new@example.invalid", "fixture-password"),
  ).toEqual({ needsEmailConfirmation: true });
  expect(client.auth.signUp).toHaveBeenCalledWith({
    email: "new@example.invalid",
    password: "fixture-password",
    options: { emailRedirectTo: window.location.origin + "/?auth=confirm" },
  });
});
it("issue #42 resends signup confirmation through the same callback", async () => {
  const gateway = createAccountGateway(client as unknown as SupabaseClient);
  await gateway.resendConfirmation("new@example.invalid");
  expect(client.auth.resend).toHaveBeenCalledWith({
    type: "signup",
    email: "new@example.invalid",
    options: { emailRedirectTo: window.location.origin + "/?auth=confirm" },
  });
});
it("issue #42 hides confirmation-resend provider errors", async () => {
  client.auth.resend.mockResolvedValue({
    data: {},
    error: { message: "private diagnostic" },
  });
  const gateway = createAccountGateway(client as unknown as SupabaseClient);
  await expect(
    gateway.resendConfirmation("new@example.invalid"),
  ).rejects.toMatchObject({
    message: "Account request failed",
    code: "ACCOUNT_ERROR",
  });
});
