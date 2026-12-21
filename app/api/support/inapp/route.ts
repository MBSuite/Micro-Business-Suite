import { NextResponse } from "next/server";
import pool, { query } from "@/lib/db";
import { resolveBridgeCredential } from "@/lib/bridge-credentials";

export const dynamic = "force-dynamic";

const MODULES = new Set(["core", "fnb", "hotel", "pharmacy", "rental", "retail", "service"]);

function bad(message: string, status = 400) {
  return NextResponse.json({ success: false, error: message }, { status });
}

function clean(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

/**
 * In-app support form -> Support Inbox (provider "inapp").
 *
 * Authenticated by the shop's own Bridge key (same per-company credential as
 * the accounting bridge), so a module can forward a ticket without a Core
 * session and the company is never taken from the request body.
 */
export async function POST(request: Request) {
  const credential = await resolveBridgeCredential(request);
  if (!credential) return bad("Unauthorized", 401);

  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return bad("Invalid JSON body");

  const shopCode = clean(body.shop_code, 50);
  const moduleName = clean(body.module, 20);
  const subject = clean(body.subject, 255) ?? "คำขอความช่วยเหลือ";
  const message = clean(body.message, 5000);
  const route = clean(body.route, 500);
  const appVersion = clean(body.app_version, 50);
  const email = clean(body.email, 254);

  if (!shopCode) return bad("shop_code is required");
  if (!moduleName || !MODULES.has(moduleName)) return bad("module is invalid");
  if (!message) return bad("message is required");
  if (email && !email.includes("@")) return bad("email is invalid");

  const companyId = credential.companyId;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: channelRows } = await client.query(
      `INSERT INTO support_channels (company_id, provider, external_id, name, status)
       VALUES ($1, 'inapp', $2, $3, 'active')
       ON CONFLICT (company_id, provider, external_id)
       DO UPDATE SET updated_at = NOW()
       RETURNING id`,
      [companyId, shopCode, `In-app: ${shopCode}`]
    );
    const channelId = channelRows[0].id;

    const { rows: threadRows } = await client.query(
      `INSERT INTO support_threads (company_id, channel_id, external_thread_id, subject, status, priority, last_message_at)
       VALUES ($1, $2, $3, $4, 'open', 'normal', NOW())
       ON CONFLICT (company_id, channel_id, external_thread_id)
       DO UPDATE SET status = CASE WHEN support_threads.status = 'closed' THEN 'open' ELSE support_threads.status END,
                     last_message_at = NOW(), updated_at = NOW()
       RETURNING id`,
      [companyId, channelId, `help:${shopCode}`, subject]
    );
    const threadId = threadRows[0].id;

    const context = {
      module: moduleName,
      shop_code: shopCode,
      route,
      app_version: appVersion,
      email,
      received_at: new Date().toISOString(),
    };
    const { rows: messageRows } = await client.query(
      `INSERT INTO support_messages (company_id, thread_id, direction, author_external_id, body, attachments)
       VALUES ($1, $2, 'in', $3, $4, $5)
       RETURNING id`,
      [companyId, threadId, shopCode, message, JSON.stringify(context)]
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
    console.error("[support] inapp create failed:", error instanceof Error ? error.message : error);
    return bad("สร้างคำขอไม่สำเร็จ", 500);
  } finally {
    client.release();
  }
}
