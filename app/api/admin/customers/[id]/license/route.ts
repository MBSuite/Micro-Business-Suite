/* eslint-disable @typescript-eslint/no-explicit-any, react-hooks/set-state-in-effect */
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isSuperAdmin } from "@/lib/permissions";

// ตั้งแต่ 2026-11-25 license authority ย้ายไป Micro-Business-Admin (MBA) ทั้งหมด
// Core ห้ามออก/ต่อ license เอง — endpoint นี้เหลือไว้ตอบ 410 เพื่อไม่ให้ flow เก่าเงียบหาย
const LICENSE_AUTHORITY_GONE = {
  success: false,
  code: "LICENSE_AUTHORITY_MBA",
  error: "การออก/ต่อ license ย้ายไปที่ Micro-Business-Admin แล้ว",
} as const;

// POST /api/admin/customers/[id]/license — ปิดแล้ว (เดิม: ออก key ใหม่ / ต่ออายุ)
export async function POST() {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const superadmin = await isSuperAdmin(session.user.id);
    if (!superadmin) return NextResponse.json({ error: "Permission denied" }, { status: 403 });

    return NextResponse.json(LICENSE_AUTHORITY_GONE, { status: 410 });
  } catch (error: any) {
    console.error("POST /api/admin/customers/[id]/license error:", error);
    return NextResponse.json({ error: "Failed to process license request" }, { status: 500 });
  }
}
