import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { auth, invalidateAuthUserCache } from "@/lib/auth";
import { query } from "@/lib/db";
import { writeAuditLog } from "@/lib/audit-log";

export async function POST() {
  const session = await auth().catch(() => null);

  if (session?.user?.id) {
    try {
      await query("UPDATE users SET password_changed_at = NOW() WHERE id = $1", [session.user.id]);
      invalidateAuthUserCache(session.user.id);
      await writeAuditLog({ actorUserId: session.user.id, actorRole: (session.user as any)?.role ?? null, action: "auth.logout", targetType: "user", targetId: session.user.id, result: "success" });
    } catch (error) {
      console.error("[LOGOUT] Failed to revoke session:", error);
      return NextResponse.json({ error: "Logout failed" }, { status: 500 });
    }
  }

  const cookieStore = await cookies();

  // Clear session cookie
  cookieStore.set("session-token", "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 0,
    path: "/",
  });

  return NextResponse.json({ success: true });
}
