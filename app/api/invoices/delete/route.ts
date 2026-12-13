/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from "next/server";
import { deleteInvoice } from "@/app/actions";
import { canAccessAdmin } from "@/lib/core-standards";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const id = body?.id;
    if (!id) return NextResponse.json({ success: false, error: "Missing id" }, { status: 400 });

    // Server-side authorization: ensure caller is admin
    const { auth, getUserCompanyId } = await import("@/lib/auth");
    const session = await auth();
    if (!session?.user || !canAccessAdmin((session.user as any).role)) {
      return NextResponse.json({ success: false, error: "Unauthorized: admin access required" }, { status: 403 });
    }

    // QW1-7 defense-in-depth: resolve company scope in route too (action already checks ownership)
    // QW1-7 defense-in-depth: ensure session maps to a company before delete (action also enforces ownership)
    await getUserCompanyId((session.user as any).id);
    const { assertCompanyQuota } = await import("@/lib/company-gate");
    const quota = await assertCompanyQuota((session.user as any).id);
    if (!quota.ok) return NextResponse.json({ success: false, error: quota.error }, { status: 403 });
    const res = await deleteInvoice(Number(id));
    if (res && res.success) {
      return NextResponse.json({ success: true });
    }
    return NextResponse.json({ success: false, error: res?.error || "Failed to delete" }, { status: 500 });
  } catch (error: any) {
    console.error("API Delete Invoice Error:", error);
    return NextResponse.json({ success: false, error: error.message || String(error) }, { status: 500 });
  }
}
