import type { SupabaseClient } from "@supabase/supabase-js";
export type TourStep = "welcome" | "profile" | "nutrition" | "chat";
export type TourStatus =
  "pending" | "in_progress" | "completed" | "skipped" | "not_required";
export type TourRecord = {
  status: TourStatus;
  step: TourStep;
  version: number;
  tourVersion: number;
};
export type TourUpdate = Pick<TourRecord, "status" | "step">;
export type OnboardingGateway = {
  load(): Promise<TourRecord | null>;
  save(
    update: TourUpdate,
    options: { expectedVersion: number },
  ): Promise<TourRecord>;
};
const columns = "user_id,status,step,version,tour_version";
function fail(message: string, code = "ONBOARDING_ERROR") {
  return Object.assign(new Error(message), { code });
}
function record(value: unknown, owner: string): TourRecord {
  const row = value as Record<string, unknown>;
  if (
    !row ||
    row.user_id !== owner ||
    ![
      "pending",
      "in_progress",
      "completed",
      "skipped",
      "not_required",
    ].includes(String(row.status)) ||
    !["welcome", "profile", "nutrition", "chat"].includes(String(row.step)) ||
    !Number.isSafeInteger(row.version) ||
    Number(row.version) < 1 ||
    !Number.isSafeInteger(row.tour_version) ||
    Number(row.tour_version) < 1
  )
    throw fail("Couldn’t load your tutorial.");
  return {
    status: row.status as TourStatus,
    step: row.step as TourStep,
    version: row.version as number,
    tourVersion: row.tour_version as number,
  };
}
export function createOnboardingGateway(
  client: SupabaseClient,
): OnboardingGateway {
  async function identity() {
    const { data, error } = await client.auth.getUser();
    if (
      error ||
      !data.user ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        data.user.id,
      )
    )
      throw fail("Sign in to continue.", "SESSION_REQUIRED");
    return data.user.id;
  }
  return {
    async load() {
      const owner = await identity();
      const { data, error } = await client
        .from("user_onboarding")
        .select(columns)
        .eq("user_id", owner)
        .maybeSingle();
      if (error) throw fail("Couldn’t load your tutorial.");
      return data ? record(data, owner) : null;
    },
    async save(update, { expectedVersion }) {
      const owner = await identity();
      const { data, error } = await client
        .from("user_onboarding")
        .update({ status: update.status, step: update.step })
        .eq("user_id", owner)
        .eq("version", expectedVersion)
        .select(columns)
        .maybeSingle();
      if (error) throw fail("Couldn’t save your tutorial.");
      if (!data)
        throw fail(
          "Tutorial changed on another device.",
          "ONBOARDING_CONFLICT",
        );
      return record(data, owner);
    },
  };
}
