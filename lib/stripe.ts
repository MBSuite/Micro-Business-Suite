import "server-only";
import Stripe from "stripe";

/**
 * Stripe client for MBSuite billing (license subscriptions).
 *
 * One Stripe customer per Core company; one subscription per branch/license.
 * Keys come from env only (never the repo). Use a restricted key with the
 * minimum permissions in production.
 */
let client: Stripe | null = null;

export function stripeClient(): Stripe | null {
  const key = (process.env.STRIPE_SECRET_KEY || "").trim();
  if (!key) return null;
  if (!client) client = new Stripe(key, { maxNetworkRetries: 2 });
  return client;
}

export function billingPriceId(): string | null {
  const id = (process.env.STRIPE_PRICE_ID || "").trim();
  return id || null;
}

export function webhookSecret(): string | null {
  const secret = (process.env.STRIPE_WEBHOOK_SECRET || "").trim();
  return secret || null;
}
