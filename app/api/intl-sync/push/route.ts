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
  await query(`
    CREATE TABLE IF NOT EXISTS intl_sync_applied (
      id bigserial PRIMARY KEY,
      idempotency_key text NOT NULL UNIQUE,
      company_id text NOT NULL,
      branch_id text NOT NULL,
      event_type text NOT NULL,
      entity_id text NOT NULL,
      apply_status text NOT NULL DEFAULT 'recorded',
      apply_note text,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);

  let maxSeq = 0;
  let inserted = 0;
  let applied = 0;
  for (const ev of events) {
    const seq = Number(ev.seq || 0);
    if (seq > maxSeq) maxSeq = seq;
    const idempotencyKey = String(ev.idempotency_key || "");
    const eventType = String(ev.event_type || "");
    const entityId = String(ev.entity_id || "");
    const result = await query<{ idempotency_key: string }>(
      `INSERT INTO intl_sync_inbox (company_id, branch_id, seq, event_type, entity_id, idempotency_key, event_data, source_created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::timestamptz)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING idempotency_key`,
      [companyId, branchId, seq, eventType, entityId, idempotencyKey, JSON.stringify(ev.event_data ?? {}), ev.created_at ?? null]
    );
    const wasInserted = Array.isArray(result.rows) && result.rows.length > 0;
    if (wasInserted) inserted += 1;

    // Draft domain-apply: idempotent marker only (no business-table mutation yet).
    // Real apply must map event_type -> domain upsert with explicit schema review.
    const note = wasInserted ? "inbox_inserted" : "duplicate_skipped";
    const applyRes = await query<{ idempotency_key: string }>(
      `INSERT INTO intl_sync_applied (idempotency_key, company_id, branch_id, event_type, entity_id, apply_status, apply_note)
       VALUES ($1,$2,$3,$4,$5,'recorded',$6)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING idempotency_key`,
      [idempotencyKey, companyId, branchId, eventType, entityId, note]
    );
    if (Array.isArray(applyRes.rows) && applyRes.rows.length > 0) applied += 1;
  }

  return NextResponse.json({ ok: true, ackedSeq: maxSeq, received: events.length, inserted, applied });
}
