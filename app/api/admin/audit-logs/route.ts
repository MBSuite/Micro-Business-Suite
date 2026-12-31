import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdmin } from "@/lib/permissions";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  if (!(await isAdmin(session.user.id))) return NextResponse.json({ success: false, error: "Permission denied" }, { status: 403 });

  const url = new URL(req.url);
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") || 100), 1), 500);
  const action = (url.searchParams.get("action") || "").trim();
  const result = (url.searchParams.get("result") || "").trim();
  const companyId = (url.searchParams.get("company_id") || "").trim();

  const actor = (url.searchParams.get("actor_user_id") || "").trim();
  const from = (url.searchParams.get("from") || "").trim();
  const to = (url.searchParams.get("to") || "").trim();
  const where: string[] = [];
  const values: unknown[] = [];
  if (action) { values.push(action); where.push(`action = $${values.length}`); }
  if (result) { values.push(result); where.push(`result = $${values.length}`); }
  if (companyId) { values.push(companyId); where.push(`company_id = $${values.length}`); }
  if (actor) { values.push(actor); where.push(`actor_user_id = $${values.length}`); }
  if (from) { values.push(from); where.push(`created_at >= $${values.length}::timestamptz`); }
  if (to) { values.push(to); where.push(`created_at <= $${values.length}::timestamptz`); }
  values.push(limit);

  try {
    const sql = `SELECT id, created_at, actor_user_id, actor_role, company_id, action, target_type, target_id, result, ip, meta
                 FROM audit_logs
                 ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
                 ORDER BY created_at DESC
                 LIMIT $${values.length}`;
    const { rows } = await query(sql, values);
    return NextResponse.json({ success: true, logs: rows });
  } catch (error: any) {
    const msg = String(error?.message || error);
    if (msg.includes("audit_logs")) {
      return NextResponse.json({ success: false, error: "audit_logs table missing. Run migrations/add_audit_logs_table.sql", code: "AUDIT_LOGS_TABLE_MISSING" }, { status: 503 });
    }
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
