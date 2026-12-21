import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { query } from "@/lib/db";
import { stripeClient, webhookSecret } from "@/lib/stripe";

export const dynamic = "force-dynamic";

async function companyForSubscription(
  stripe: Stripe,
  subscription: Stripe.Subscription
): Promise<number | null> {
  const fromMeta = Number(subscription.metadata?.company_id);
  if (Number.isInteger(fromMeta) && fromMeta > 0) return fromMeta;
  const customerId =
    typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id;
  const { rows } = await query(
    `SELECT company_id FROM billing_customers WHERE stripe_customer_id = $1 LIMIT 1`,
    [customerId]
  );
  const companyId = Number(rows[0]?.company_id);
  return Number.isInteger(companyId) && companyId > 0 ? companyId : null;
}

async function upsertSubscription(stripe: Stripe, subscription: Stripe.Subscription) {
  const companyId = await companyForSubscription(stripe, subscription);
  if (!companyId) {
    console.error("[billing] cannot map subscription to a company:", subscription.id);
    return;
  }
  const item = subscription.items.data[0];
  const periodEnd = item?.current_period_end
    ? new Date(item.current_period_end * 1000).toISOString()
    : null;
  await query(
    `INSERT INTO billing_subscriptions
       (company_id, stripe_subscription_id, stripe_customer_id, price_id, quantity, status,
        current_period_end, cancel_at_period_end, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())
     ON CONFLICT (stripe_subscription_id) DO UPDATE SET
       company_id = EXCLUDED.company_id,
       price_id = EXCLUDED.price_id,
       quantity = EXCLUDED.quantity,
       status = EXCLUDED.status,
       current_period_end = EXCLUDED.current_period_end,
       cancel_at_period_end = EXCLUDED.cancel_at_period_end,
       updated_at = NOW()`,
    [
      companyId,
      subscription.id,
      typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id,
      item?.price?.id ?? null,
      item?.quantity ?? 1,
      subscription.status,
      periodEnd,
      subscription.cancel_at_period_end,
    ]
  );
}

/** Stripe webhook: the only trustworthy source of subscription state. */
export async function POST(request: Request) {
  const stripe = stripeClient();
  const secret = webhookSecret();
  if (!stripe || !secret) {
    return NextResponse.json({ error: "Stripe webhook is not configured" }, { status: 503 });
  }
  const signature = request.headers.get("stripe-signature") || "";
  const raw = await request.text();

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(raw, signature, secret);
  } catch {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object;
        if (session.mode === "subscription" && session.subscription) {
          const sub = await stripe.subscriptions.retrieve(String(session.subscription));
          await upsertSubscription(stripe, sub);
        }
        break;
      }
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
      case "customer.subscription.paused":
      case "customer.subscription.resumed": {
        await upsertSubscription(stripe, event.data.object);
        break;
      }
      default:
        break;
    }
  } catch (error) {
    console.error("[billing] webhook apply failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "apply failed" }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
