/* eslint-disable @typescript-eslint/no-explicit-any */
// app/api/bridge/admin-license/route.ts
// Bridge เฉพาะงาน Admin License: เหลือ VERIFY อย่างเดียว
//   ตั้งแต่ 2026-11-25 (LICENSE_STANDARD N1) license authority = Micro-Business-Admin (MBA)
//   Core ไม่มีสิทธิ์เซ็น/ออก/ต่อ/ระงับ license อีกต่อไป — action เหล่านั้นตอบ 410
//                          VERIFY ยังใช้ MBS_ADMIN_LICENSE_TOKEN; v1 ใช้ LICENSE_SALT, v2 ใช้ LICENSE_PUBLIC_KEY
import { NextResponse } from "next/server";
import { hasBridgeServiceToken } from "@/lib/bridge-auth.mjs";
import { verifyLicenseKeyAuto } from "@/lib/license";
import { getRequestIp, getRequestUserAgent, writeAuditLog } from "@/lib/audit-log";

export const dynamic = "force-dynamic";

const RETIRED_ACTIONS = ["ISSUE", "RENEW", "REVOKE"] as const;

const bad = (message: string, status = 400, extra?: Record<string, unknown>) =>
  NextResponse.json({ success: false, error: message, ...extra }, { status });

function errorMessage(error: any): string {
  return error instanceof Error ? error.message : String(error);
}

const LICENSE_AUTHORITY_GONE = {
  success: false,
  code: "LICENSE_AUTHORITY_MBA",
  error: "การออก/ต่อ license ย้ายไปที่ Micro-Business-Admin แล้ว",
} as const;

/**
 * POST /api/bridge/admin-license
 * body: { action: VERIFY, key }
 * ISSUE/RENEW/REVOKE → 410 LICENSE_AUTHORITY_MBA (ย้ายไป MBA ทั้งหมด)
 */
export async function POST(request: Request) {
  const configuredToken = process.env.MBS_ADMIN_LICENSE_TOKEN || "";
  if (!configuredToken) {
    return bad("ADMIN_LICENSE_BRIDGE_NOT_CONFIGURED: MBS_ADMIN_LICENSE_TOKEN is not set", 503);
  }
  if (!hasBridgeServiceToken(request, configuredToken)) {
    await writeAuditLog({ action: "bridge.admin_license", targetType: "license", result: "denied", ip: getRequestIp(request), userAgent: getRequestUserAgent(request), meta: { reason: "unauthorized" } });
    return bad("Unauthorized", 401);
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return bad("Invalid JSON");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return bad("Invalid body");

  const action = String(body.action ?? "").toUpperCase();

  if ((RETIRED_ACTIONS as readonly string[]).includes(action)) {
    return NextResponse.json(LICENSE_AUTHORITY_GONE, { status: 410 });
  }
  if (action !== "VERIFY") {
    return bad(`action ต้องเป็น VERIFY (ISSUE/RENEW/REVOKE ย้ายไป Micro-Business-Admin แล้ว)`);
  }

  try {
    // VERIFY — อ่านอย่างเดียว รองรับทั้ง v1 (MBS.) และ v2 (MBS2.)
    const key = String(body.key ?? "").trim();
    if (!key.startsWith("MBS.") && !key.startsWith("MBS2.")) {
      return bad("key ต้องเป็น license key ที่ขึ้นต้นด้วย MBS. หรือ MBS2.");
    }
    const result = verifyLicenseKeyAuto(key);
    await writeAuditLog({ action: "bridge.admin_license.verify", targetType: "license", result: result.valid ? "success" : "fail", ip: getRequestIp(request), userAgent: getRequestUserAgent(request), meta: { valid: result.valid } });
    return NextResponse.json({
      success: true,
      action,
      valid: result.valid,
      error: result.error ?? null,
      payload: result.payload ?? null,
    });
  } catch (error) {
    // อย่า log payload/token/salt — log เฉพาะข้อความ error
    console.error("POST /api/bridge/admin-license error:", errorMessage(error));
    return bad(errorMessage(error) || "Failed to process license", 500);
  }
}
