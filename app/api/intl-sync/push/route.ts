import { NextResponse } from "next/server";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * INTL PoC hub intake (LOCAL/DRAFT ONLY).
 * Guarded by INTL_SYNC_HUB_ENABLED=true. No prod use without approval+TOTP.
 * Accepts outbox events from branch sync-agent and stores idempotently.
 */
export async function POST(req: Request) {
  if (process.env.INTL_SYNC_HUB_ENABLED !== "true") {
    return NextResponse.json({ error: "not_enabled" }, { status: 404 });
  }

  const token = req.headers.get("x-branch-sync-token") || "";
  const expected = process.env.INTL_SYNC_BRANCH_TOKEN || "";
  if (!expected || token !== expected) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => null) as {
    companyId?: string; branchId?: string;
    events?: Array<{ seq: number; event_type: string; entity_id: string; idempotency_key: string; event_data: unknown; created_at?: string }>;
  } | null;
  const companyId = String(body?.companyId || "");
  const branchId = String(body?.branchId || "");
  const events = Array.isArray(body?.events) ? body!.events! : [];
  if (!companyId || !branchId || events.length === 0) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  // Draft: ensure intake table exists (local PoC only). Formal migration required before real use.
  await query(`
    CREATE TABLE IF NOT EXISTS intl_sync_inbox (
      id bigserial PRIMARY KEY,
      company_id text NOT NULL,
      branch_id text NOT NULL,
      seq bigint NOT NULL,
      event_type text NOT NULL,
      entity_id text NOT NULL,
      idempotency_key text NOT NULL UNIQUE,
      event_data jsonb NOT NULL,
      source_created_at timestamptz,
      received_at timestamptz NOT NULL DEFAULT now()
    )`);

  let maxSeq = 0;
  for (const ev of events) {
    const seq = Number(ev.seq || 0);
    if (seq > maxSeq) maxSeq = seq;
    await query(
      `INSERT INTO intl_sync_inbox (company_id, branch_id, seq, event_type, entity_id, idempotency_key, event_data, source_created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::timestamptz)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [
        companyId,
        branchId,
        seq,
        String(ev.event_type || ""),
        String(ev.entity_id || ""),
        String(ev.idempotency_key || ""),
        JSON.stringify(ev.event_data ?? {}),
        ev.created_at ?? null,
      ]
    );
  }

  return NextResponse.json({ ok: true, ackedSeq: maxSeq, received: events.length });
}
