import Stripe from "stripe";
import { HttpError, json } from "./http";
import { billingUser, planFor, PLANS, usageMonth } from "./plans";
import type { AppEnv, UserRow } from "./types";

type UsageRow = {
  requests: number;
  web_requests: number;
  input_tokens: number;
  output_tokens: number;
  used_units: number;
};

function stripeClient(env: AppEnv): Stripe {
  if (!env.STRIPE_SECRET_KEY) {
    throw new HttpError(503, "Billing is not configured: STRIPE_SECRET_KEY is missing.");
  }
  return new Stripe(env.STRIPE_SECRET_KEY, {
    httpClient: Stripe.createFetchHttpClient(),
  });
}

export async function billingStatus(env: AppEnv, user: UserRow): Promise<Response> {
  const account = await billingUser(env, user.id);
  const plan = planFor(account);
  const usage = await env.DB.prepare(
    `SELECT requests, web_requests, input_tokens, output_tokens, used_units
     FROM ai_usage_monthly WHERE user_id = ? AND month = ?`,
  ).bind(user.id, usageMonth()).first<UsageRow>();
  return json({
    plan: plan.id,
    planName: plan.name,
    monthlyPriceUsd: plan.monthlyPriceUsd,
    subscriptionStatus: account.stripe_subscription_status,
    currentPeriodEnd: account.stripe_current_period_end,
    usage: {
      inputTokens: usage?.input_tokens ?? 0,
      outputTokens: usage?.output_tokens ?? 0,
      usedAiUnits: usage?.used_units ?? 0,
    },
    limits: {
      monthlyAiUnits: plan.monthlyAiUnits,
    },
    tiers: {
      free: publicPlan(PLANS.free),
      pro: publicPlan(PLANS.pro),
    },
  });
}

export async function createCheckout(
  request: Request,
  env: AppEnv,
  user: UserRow,
): Promise<Response> {
  if (!env.STRIPE_PRICE_ID) {
    throw new HttpError(503, "Billing is not configured: STRIPE_PRICE_ID is missing.");
  }
  const account = await billingUser(env, user.id);
  if (planFor(account).id === "pro") {
    throw new HttpError(409, "This account already has Pro. Open billing management instead.");
  }
  const origin = new URL(request.url).origin;
  const session = await stripeClient(env).checkout.sessions.create({
    mode: "subscription",
    line_items: [{ price: env.STRIPE_PRICE_ID, quantity: 1 }],
    success_url: `${origin}/documents?billing=success`,
    cancel_url: `${origin}/documents?billing=cancelled`,
    client_reference_id: user.id,
    metadata: { app: "humanpenned", user_id: user.id },
    subscription_data: { metadata: { app: "humanpenned", user_id: user.id } },
    allow_promotion_codes: true,
    ...(account.stripe_customer_id
      ? { customer: account.stripe_customer_id }
      : { customer_email: user.email }),
  });
  if (!session.url) throw new Error("Stripe created a Checkout Session without a URL.");
  return json({ url: session.url });
}

export async function createPortal(
  request: Request,
  env: AppEnv,
  user: UserRow,
): Promise<Response> {
  const account = await billingUser(env, user.id);
  if (!account.stripe_customer_id) {
    throw new HttpError(409, "This account does not have a Stripe billing profile yet.");
  }
  const session = await stripeClient(env).billingPortal.sessions.create({
    customer: account.stripe_customer_id,
    return_url: `${new URL(request.url).origin}/documents`,
  });
  return json({ url: session.url });
}

export async function stripeWebhook(request: Request, env: AppEnv): Promise<Response> {
  if (!env.STRIPE_WEBHOOK_SECRET) {
    throw new HttpError(503, "Billing is not configured: STRIPE_WEBHOOK_SECRET is missing.");
  }
  const signature = request.headers.get("stripe-signature");
  if (!signature) throw new HttpError(400, "Stripe signature is missing.");
  const payload = await request.text();
  let event: Stripe.Event;
  try {
    event = await stripeClient(env).webhooks.constructEventAsync(
      payload,
      signature,
      env.STRIPE_WEBHOOK_SECRET,
      undefined,
      Stripe.createSubtleCryptoProvider(),
    );
  } catch (error) {
    console.error("Stripe webhook signature verification failed", error);
    throw new HttpError(400, "Stripe signature is invalid.");
  }

  const existing = await env.DB.prepare(
    "SELECT status FROM stripe_events WHERE id = ?",
  ).bind(event.id).first<{ status: "processing" | "processed" }>();
  if (existing?.status === "processed") return json({ received: true, duplicate: true });
  if (existing?.status === "processing") {
    throw new HttpError(409, "This Stripe event is already being processed.");
  }
  const now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO stripe_events (id, type, status, created_at) VALUES (?, ?, 'processing', ?)",
  ).bind(event.id, event.type, now).run();

  try {
    await applyStripeEvent(env, event);
    await env.DB.prepare(
      "UPDATE stripe_events SET status = 'processed', processed_at = ? WHERE id = ?",
    ).bind(new Date().toISOString(), event.id).run();
  } catch (error) {
    await env.DB.prepare("DELETE FROM stripe_events WHERE id = ?").bind(event.id).run();
    throw error;
  }
  return json({ received: true });
}

async function applyStripeEvent(env: AppEnv, event: Stripe.Event): Promise<void> {
  if (event.type === "checkout.session.completed") {
    const session = event.data.object;
    if (session.metadata?.app !== "humanpenned") return;
    const userId = session.metadata?.user_id ?? session.client_reference_id;
    const customerId = stripeId(session.customer);
    const subscriptionId = stripeId(session.subscription);
    if (!userId || !customerId || !subscriptionId) {
      throw new Error("A completed Human Penned Checkout Session is missing its user, customer, or subscription.");
    }
    const subscription = await stripeClient(env).subscriptions.retrieve(subscriptionId);
    await updateSubscription(env, userId, customerId, subscription);
    return;
  }

  if (
    event.type === "customer.subscription.created" ||
    event.type === "customer.subscription.updated" ||
    event.type === "customer.subscription.deleted"
  ) {
    const subscription = event.data.object;
    if (subscription.metadata.app !== "humanpenned") return;
    const customerId = stripeId(subscription.customer);
    if (!customerId) throw new Error("A Stripe subscription event is missing its customer.");
    const userId = subscription.metadata.user_id ?? await userIdForCustomer(env, customerId);
    if (!userId) throw new Error(`No Human Penned user is linked to Stripe customer ${customerId}.`);
    await updateSubscription(env, userId, customerId, subscription);
    return;
  }

  if (event.type === "invoice.paid" || event.type === "invoice.payment_failed") {
    const customerId = stripeId(event.data.object.customer);
    if (!customerId) throw new Error("A Stripe invoice event is missing its customer.");
    const linked = await env.DB.prepare(
      "SELECT id, stripe_subscription_id FROM users WHERE stripe_customer_id = ?",
    ).bind(customerId).first<{ id: string; stripe_subscription_id: string | null }>();
    // This Stripe account also serves unrelated products. Acknowledge their events
    // without importing them into Human Penned's billing state.
    if (!linked?.stripe_subscription_id) return;
    const subscription = await stripeClient(env).subscriptions.retrieve(linked.stripe_subscription_id);
    if (subscription.metadata.app !== "humanpenned") return;
    await updateSubscription(env, linked.id, customerId, subscription);
  }
}

async function updateSubscription(
  env: AppEnv,
  userId: string,
  customerId: string,
  subscription: Stripe.Subscription,
): Promise<void> {
  const periodEnd = subscription.items.data.reduce(
    (latest, item) => Math.max(latest, item.current_period_end),
    0,
  );
  const result = await env.DB.prepare(
    `UPDATE users SET
       stripe_customer_id = ?, stripe_subscription_id = ?,
       stripe_subscription_status = ?, stripe_current_period_end = ?, updated_at = ?
     WHERE id = ?`,
  ).bind(
    customerId,
    subscription.id,
    subscription.status,
    periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
    new Date().toISOString(),
    userId,
  ).run();
  if (result.meta.changes !== 1) throw new Error(`Stripe referenced unknown Human Penned user ${userId}.`);
}

async function userIdForCustomer(env: AppEnv, customerId: string): Promise<string | null> {
  const row = await env.DB.prepare(
    "SELECT id FROM users WHERE stripe_customer_id = ?",
  ).bind(customerId).first<{ id: string }>();
  return row?.id ?? null;
}

function stripeId(value: string | { id: string } | null): string | null {
  if (typeof value === "string") return value;
  return value?.id ?? null;
}

function publicPlan(plan: (typeof PLANS)[keyof typeof PLANS]) {
  return {
    id: plan.id,
    name: plan.name,
    monthlyPriceUsd: plan.monthlyPriceUsd,
    monthlyAiUnits: plan.monthlyAiUnits,
  };
}
