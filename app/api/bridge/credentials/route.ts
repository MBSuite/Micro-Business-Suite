// app/api/bridge/credentials/route.ts
// Core admin manages per-company Bridge keys. The plaintext key is returned
// exactly once on issue; only its sha256 hash is stored.
import { NextResponse } from "next/server";
import { auth, getUserCompanyId } from "@/lib/auth";
import { isAdmin, isSuperAdmin } from "@/lib/permissions";
import {
  issueBridgeCredential,
  listBridgeCredentials,
} from "@/lib/bridge-credentials";

export const dynamic = "force-dynamic";

function fail(error: string, status = 400, errorCode?: string) {
  return NextResponse.json(
    { success: false, error, ...(errorCode ? { error_code: errorCode } : {}) },
    { status }
  );
}

async function resolveCompanyId(requested: unknown, userId: string) {
  if (requested !== undefined && requested !== null && requested !== "") {
    const companyId = Number(requested);
    if (!Number.isInteger(companyId) || companyId < 1) return { error: "company_id ไม่ถูกต้อง" as string };
    const superAdmin = await isSuperAdmin(userId);
    const own = await getUserCompanyId(userId);
    if (!superAdmin && companyId !== own) return { error: "company_id ไม่ตรงกับบริษัทของผู้เรียก" as string, status: 403 };
    return { companyId };
  }
  return { companyId: await getUserCompanyId(userId) };
}

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return fail("Unauthorized", 401);
  if (!(await isAdmin(session.user.id))) return fail("Permission denied", 403, "FORBIDDEN");

  try {
    const companyId = await getUserCompanyId(session.user.id);
    const credentials = await listBridgeCredentials(companyId);
    return NextResponse.json({ success: true, company_id: companyId, credentials });
  } catch (error) {
    const message = String((error as { message?: string }).message || "");
    if (message.includes("bridge_credentials")) {
      return fail("ยังไม่ได้รัน migration add_bridge_credentials.sql", 503, "TABLE_MISSING");
    }
    return fail("โหลดรายการคีย์ไม่สำเร็จ", 500);
  }
}

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return fail("Unauthorized", 401);
  if (!(await isAdmin(session.user.id))) return fail("Permission denied", 403, "FORBIDDEN");

  let body: { company_id?: unknown; label?: unknown };
  try {
    body = await request.json();
  } catch {
    return fail("Invalid JSON body", 400, "INVALID_BODY");
  }

  const resolved = await resolveCompanyId(body.company_id, session.user.id);
  if ("error" in resolved) return fail(resolved.error as string, resolved.status ?? 400);
  const companyId = resolved.companyId as number;

  const label =
    typeof body.label === "string" && body.label.trim() !== ""
      ? body.label.trim().slice(0, 100)
      : null;

  try {
    const created = await issueBridgeCredential({
      companyId,
      label,
      createdBy: Number(session.user.id) || null,
    });
    // The key is shown once and never returned again.
    return NextResponse.json({
      success: true,
      id: created.id,
      company_id: companyId,
      key: created.key,
      notice: "เก็บคีย์นี้ไว้ให้ดี ระบบแสดงเพียงครั้งเดียว",
    });
  } catch (error) {
    const message = String((error as { message?: string }).message || "");
    if (message.includes("bridge_credentials")) {
      return fail("ยังไม่ได้รัน migration add_bridge_credentials.sql", 503, "TABLE_MISSING");
    }
    return fail("สร้างคีย์ไม่สำเร็จ", 500);
  }
}
