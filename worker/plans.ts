import type { AppEnv, UserRow } from "./types";

export const PLANS = {
  free: {
    id: "free",
    name: "Free",
    monthlyPriceUsd: 0,
    monthlyAiUnits: 250_000,
    outputTokenWeight: 6,
    webSearchUnits: 50_000,
    researchTokenUnitScale: 1,
    assistantTokenUnitScale: 1,
    model: "gpt-5.6-luna",
    maxContextCharacters: 24_000,
    maxOutputTokens: 1_600,
  },
  pro: {
    id: "pro",
    name: "Pro",
    monthlyPriceUsd: 10,
    monthlyAiUnits: 2_000_000,
    outputTokenWeight: 6,
    webSearchUnits: 5_000,
    researchTokenUnitScale: 0.1,
    assistantTokenUnitScale: 2.5,
    model: "gpt-5.6-sol",
    maxContextCharacters: 60_000,
    maxOutputTokens: 2_000,
  },
} as const;

export type PlanId = keyof typeof PLANS;
export type Plan = (typeof PLANS)[PlanId];

export type BillingUser = UserRow & {
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  stripe_subscription_status: string | null;
  stripe_current_period_end: string | null;
};

export async function billingUser(env: AppEnv, userId: string): Promise<BillingUser> {
  const row = await env.DB.prepare(
    `SELECT id, google_sub, email, name, avatar_url, is_admin, crash_telemetry_enabled,
            stripe_customer_id, stripe_subscription_id,
            stripe_subscription_status, stripe_current_period_end
     FROM users WHERE id = ?`,
  ).bind(userId).first<BillingUser>();
  if (!row) throw new Error("The signed-in user no longer exists.");
  return row;
}

export function planFor(user: Pick<BillingUser, "stripe_subscription_status">): Plan {
  return user.stripe_subscription_status === "active" ||
    user.stripe_subscription_status === "trialing"
    ? PLANS.pro
    : PLANS.free;
}

export function usageMonth(date = new Date()): string {
  return date.toISOString().slice(0, 7);
}
