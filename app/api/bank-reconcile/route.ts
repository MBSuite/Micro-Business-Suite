// Skeleton: AI Bank Reconcile endpoint
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdmin } from "@/lib/permissions";

export async function POST(_req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await isAdmin(session.user.id))) {
    return NextResponse.json({ error: "Permission denied" }, { status: 403 });
  }
  return NextResponse.json(
    { error: "ฟีเจอร์นี้ยังไม่เปิดใช้งาน", code: "NOT_IMPLEMENTED" },
    { status: 501 }
  );
}
