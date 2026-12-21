import { NextResponse } from "next/server";
import { auth, getUserCompanyId } from "@/lib/auth";
import { query } from "@/lib/db";
import { billingPriceId, stripeClient } from "@/lib/stripe";

export const dynamic = "force-dynamic";

function randomTag(): string {
  return Math.random().toString(36).replace(/[^a-z0-9]/g, "").slice(0, 8).padEnd(8, "x");
}

/** Starts a Stripe Checkout subscription for the caller's company. */
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const stripe = stripeClient();
  const price = billingPriceId();
  if (!stripe || !price) {
    return NextResponse.json(
      { error: "ยังไม่ได้ตั้งค่า Stripe (STRIPE_SECRET_KEY / STRIPE_PRICE_ID)" },
      { status: 503 }
    );
  }

  let companyId: number;
  try {
    companyId = await getUserCompanyId(session.user.id);
  } catch {
    return NextResponse.json({ error: "ไม่พบบริษัทของผู้ใช้" }, { status: 403 });
  }

  try {
    const { rows } = await query(
      `SELECT stripe_customer_id FROM billing_customers WHERE company_id = $1 LIMIT 1`,
      [companyId]
    );
    let customerId: string | null = rows[0]?.stripe_customer_id ?? null;
    if (!customerId) {
      const customer = await stripe.customers.create({
        metadata: { company_id: String(companyId) },
      });
      await query(
        `INSERT INTO billing_customers (company_id, stripe_customer_id)
         VALUES ($1, $2)
         ON CONFLICT (company_id) DO UPDATE SET stripe_customer_id = EXCLUDED.stripe_customer_id`,
        [companyId, customer.id]
      );
      customerId = customer.id;
    }

    const origin = new URL(request.url).origin;
    const checkout = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer: customerId,
      line_items: [{ price, quantity: 1 }],
      success_url: `${origin}/billing?checkout=success`,
      cancel_url: `${origin}/billing?checkout=cancel`,
      integration_identifier: `mbsuite_license_${randomTag()}`,
      subscription_data: { metadata: { company_id: String(companyId) } },
    });

    return NextResponse.json({ url: checkout.url });
  } catch (error) {
    console.error("[billing] checkout failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "สร้างรายการชำระเงินไม่สำเร็จ" }, { status: 500 });
  }
}
