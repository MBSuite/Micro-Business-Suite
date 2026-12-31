import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { auth } from "@/lib/auth";
import { canAccessAdmin } from "@/lib/core-standards";
import { writeAuditLog } from "@/lib/audit-log";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!canAccessAdmin(session.user.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    if (!file) {
      return NextResponse.json({ error: "No backup file provided" }, { status: 400 });
    }
    const text = await file.text();

    // Basic JSON restore (skeleton for safety)
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: "File must be JSON backup" }, { status: 400 });
    }

    const parsedObj = parsed as { tables?: Record<string, unknown>; meta?: unknown } | null;
    if (!parsedObj?.tables) {
      return NextResponse.json({ error: "Invalid backup format: missing tables" }, { status: 400 });
    }

    await writeAuditLog({ actorUserId: session.user.id, actorRole: String(session.user.role||""), action: "admin.restore.validate", targetType: "backup_file", targetId: file.name, result: "success", meta: { tables: Object.keys(parsedObj.tables || {}).slice(0,50) } });
    return NextResponse.json({
      success: true,
      message: "Restore file validated — full database restoration requires manual execution (security guard). Tables detected: " + Object.keys(parsedObj.tables || {}).join(", "),
      meta: parsedObj.meta || {},
    });
  } catch (error: unknown) {
    console.error("[ERROR] Restore operation failed:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
