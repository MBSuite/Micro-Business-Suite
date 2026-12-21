import { NextResponse } from "next/server";
import { auth, getUserCompanyId } from "@/lib/auth";
import { query } from "@/lib/db";
import { stripeClient } from "@/lib/stripe";

export const dynamic = "force-dynamic";

/** Opens the Stripe Customer Portal so the merchant manages cards and
 * cancellation themselves (no card data touches our servers). */
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const stripe = stripeClient();
  if (!stripe) {
    return NextResponse.json({ error: "ยังไม่ได้ตั้งค่า Stripe" }, { status: 503 });
  }

  try {
    const companyId = await getUserCompanyId(session.user.id);
    const { rows } = await query(
      `SELECT stripe_customer_id FROM billing_customers WHERE company_id = $1 LIMIT 1`,
      [companyId]
    );
    const customerId: string | null = rows[0]?.stripe_customer_id ?? null;
    if (!customerId) {
      return NextResponse.json({ error: "ยังไม่มีประวัติการชำระเงิน" }, { status: 400 });
    }
    const origin = new URL(request.url).origin;
    const portal = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: `${origin}/billing`,
    });
    return NextResponse.json({ url: portal.url });
  } catch (error) {
    console.error("[billing] portal failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "เปิดหน้าจัดการไม่สำเร็จ" }, { status: 500 });
  }
}
