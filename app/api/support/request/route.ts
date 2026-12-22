import { NextResponse } from "next/server";
import pool from "@/lib/db";
import { auth } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * In-app support request for a signed-in Core user (shop owner/admin).
 *
 * Modules without a Core session forward through /api/support/inapp with the
 * shop's Bridge key; here the session already identifies the company, so the
 * same inbox tables are written directly.
 */
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as
    | { subject?: unknown; message?: unknown }
    | null;
  const subject =
    typeof body?.subject === "string" && body.subject.trim()
      ? body.subject.trim().slice(0, 255)
      : "คำขอความช่วยเหลือ";
  const message = typeof body?.message === "string" ? body.message.trim().slice(0, 5000) : "";
  if (!message) {
    return NextResponse.json({ success: false, error: "กรุณาระบุรายละเอียดปัญหา" }, { status: 400 });
  }

  const client = await pool.connect();
  try {
    const { rows: userRows } = await client.query(
      `SELECT u.company_id, u.email FROM users u WHERE u.id = $1 LIMIT 1`,
      [session.user.id]
    );
    const companyId = Number(userRows[0]?.company_id);
    if (!Number.isInteger(companyId) || companyId < 1) {
      return NextResponse.json(
        { success: false, error: "ไม่พบบริษัทของผู้ใช้" },
        { status: 403 }
      );
    }
    const email = String(userRows[0]?.email ?? session.user.email ?? "");

    await client.query("BEGIN");
    const { rows: channelRows } = await client.query(
      `INSERT INTO support_channels (company_id, provider, external_id, name, status)
       VALUES ($1, 'inapp', $2, $3, 'active')
       ON CONFLICT (company_id, provider, external_id)
       DO UPDATE SET updated_at = NOW()
       RETURNING id`,
      [companyId, email || `company:${companyId}`, `In-app: ${email || companyId}`]
    );
    const channelId = channelRows[0].id;

    const { rows: threadRows } = await client.query(
      `INSERT INTO support_threads (company_id, channel_id, external_thread_id, subject, status, priority, last_message_at)
       VALUES ($1, $2, $3, $4, 'open', 'normal', NOW())
       ON CONFLICT (company_id, channel_id, external_thread_id)
       DO UPDATE SET status = CASE WHEN support_threads.status = 'closed' THEN 'open' ELSE support_threads.status END,
                     last_message_at = NOW(), updated_at = NOW()
       RETURNING id`,
      [companyId, channelId, `help:${email || companyId}`, subject]
    );
    const threadId = threadRows[0].id;

    const { rows: messageRows } = await client.query(
      `INSERT INTO support_messages (company_id, thread_id, direction, author_external_id, body, attachments)
       VALUES ($1, $2, 'in', $3, $4, $5)
       RETURNING id`,
      [
        companyId,
        threadId,
        email || null,
        message,
        JSON.stringify({ module: "core", route: "/help", received_at: new Date().toISOString() }),
      ]
    );

    await client.query("COMMIT");
    const ticketId = Number(messageRows[0].id);
    return NextResponse.json({
      success: true,
      ticket: `SUP-${String(ticketId).padStart(5, "0")}`,
      thread_id: threadId,
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("[support] request failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ success: false, error: "สร้างคำขอไม่สำเร็จ" }, { status: 500 });
  } finally {
    client.release();
  }
}
