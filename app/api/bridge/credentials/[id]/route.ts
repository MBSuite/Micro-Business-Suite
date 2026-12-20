// app/api/bridge/credentials/[id]/route.ts
// Revokes one Bridge key. Scoped to the caller's company so an admin cannot
// revoke another tenant's key by guessing its id.
import { NextResponse } from "next/server";
import { auth, getUserCompanyId } from "@/lib/auth";
import { isAdmin } from "@/lib/permissions";
import { revokeBridgeCredential } from "@/lib/bridge-credentials";

export const dynamic = "force-dynamic";

export async function DELETE(
  _request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  if (!(await isAdmin(session.user.id))) {
    return NextResponse.json({ success: false, error: "Permission denied" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId < 1) {
    return NextResponse.json({ success: false, error: "id ไม่ถูกต้อง" }, { status: 400 });
  }

  try {
    const companyId = await getUserCompanyId(session.user.id);
    const revoked = await revokeBridgeCredential(numericId, companyId);
    if (!revoked) {
      return NextResponse.json(
        { success: false, error: "ไม่พบคีย์นี้หรือถูกยกเลิกแล้ว" },
        { status: 404 }
      );
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    const message = String((error as { message?: string }).message || "");
    if (message.includes("bridge_credentials")) {
      return NextResponse.json(
        { success: false, error: "ยังไม่ได้รัน migration add_bridge_credentials.sql" },
        { status: 503 }
      );
    }
    return NextResponse.json({ success: false, error: "ยกเลิกคีย์ไม่สำเร็จ" }, { status: 500 });
  }
}
