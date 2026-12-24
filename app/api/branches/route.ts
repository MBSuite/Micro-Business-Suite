// app/api/branches/route.ts
import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { auth, getUserCompanyId } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const companyId = await getUserCompanyId(session.user.id);
  const { rows } = await query(`SELECT * FROM branches WHERE company_id = $1 ORDER BY is_main DESC, name`, [companyId]);
  return NextResponse.json({ success: true, data: rows });
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const companyId = await getUserCompanyId(session.user.id);
  const { assertCompanyQuota } = await import("@/lib/company-gate");
  const quota = await assertCompanyQuota(session.user.id);
  if (!quota.ok) return NextResponse.json({ error: quota.error }, { status: 403 });
  const b = await req.json();
  if (!b.code || !b.name) return NextResponse.json({ error: "code and name required" }, { status: 400 });
  try {
    const { rows } = await query(
      `INSERT INTO branches (company_id, code, name, address, phone, is_main, is_active) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [companyId, b.code, b.name, b.address || null, b.phone || null, !!b.is_main, b.is_active !== false]
    );
    return NextResponse.json({ success: true, data: rows[0] });
  } catch (err: any) {
    // รหัสสาขาซ้ำในบริษัทเดียวกันเป็นข้อผิดพลาดของผู้ใช้ ไม่ใช่ 500
    if (err?.code === "23505") {
      return NextResponse.json(
        { error: `รหัสสาขา "${b.code}" มีอยู่ในบริษัทนี้แล้ว` },
        { status: 409 }
      );
    }
    console.error("POST /api/branches failed:", err?.message || err);
    return NextResponse.json({ error: "เพิ่มสาขาไม่สำเร็จ กรุณาลองใหม่อีกครั้ง" }, { status: 500 });
  }
}
