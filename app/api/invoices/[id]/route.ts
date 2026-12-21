import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { auth } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** One invoice for the edit screen, scoped to the caller's company in the
 * same query (no extra round-trips on a high-latency link). */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await ctx.params;
  if (!/^[0-9]+$/.test(id)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  try {
    const res = await query(
      `SELECT i.*, c.name as customer_name
       FROM invoices i
       LEFT JOIN contacts c ON i.contact_id = c.id AND c.company_id = i.company_id
       WHERE i.id = $1
         AND i.company_id = (SELECT company_id FROM users WHERE id = $2 LIMIT 1)`,
      [id, session.user.id]
    );
    if (res.rows.length === 0) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    return NextResponse.json({ invoice: res.rows[0] });
  } catch (error) {
    console.error("[invoices] get failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Failed to load invoice" }, { status: 500 });
  }
}
