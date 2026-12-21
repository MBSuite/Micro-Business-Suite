import { NextResponse } from "next/server";
import { auth, getUserCompanyId } from "@/lib/auth";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const companyId = await getUserCompanyId(session.user.id);
  const { rows } = await query(
    `SELECT stripe_subscription_id, status, price_id, quantity, current_period_end, cancel_at_period_end
     FROM billing_subscriptions
     WHERE company_id = $1
     ORDER BY updated_at DESC`,
    [companyId]
  );
  return NextResponse.json({ company_id: companyId, subscriptions: rows });
}
