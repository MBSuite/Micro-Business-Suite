import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

// Draft PoC guards (local only; real deployment needs gateway/APIM limits):
// - max 500 events per push batch
// - max 120 pushes/min per branch token (in-process window; resets on restart)
const MAX_BATCH_EVENTS = 500;
const RATE_LIMIT_PER_MIN = 120;
const rateWindow = new Map<string, number[]>();

function tokenMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function isRateLimited(token: string): boolean {
  const now = Date.now();
  const hits = (rateWindow.get(token) ?? []).filter((t) => now - t < 60_000);
  hits.push(now);
  rateWindow.set(token, hits);
  return hits.length > RATE_LIMIT_PER_MIN;
}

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
  if (!expected || !tokenMatches(token, expected)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (isRateLimited(token)) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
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
  if (events.length > MAX_BATCH_EVENTS) {
    return NextResponse.json({ error: "batch_too_large", max: MAX_BATCH_EVENTS }, { status: 413 });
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
  // Draft latest-state projection (staging only — NOT Core accounting/business
  // tables). One row per (company, branch, entity kind, entity); the event
  // with the highest source seq wins, so replays/out-of-order deliveries are
  // safe. Tombstones (payload.deleted=true) keep a deleted=true row.
  await query(`
    CREATE TABLE IF NOT EXISTS intl_sync_projection (
      id bigserial PRIMARY KEY,
      company_id text NOT NULL,
      branch_id text NOT NULL,
      entity_kind text NOT NULL,
      entity_id text NOT NULL,
      event_type text NOT NULL,
      payload jsonb NOT NULL,
      deleted boolean NOT NULL DEFAULT false,
      source_seq bigint NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (company_id, branch_id, entity_kind, entity_id)
    )`);

  let maxSeq = 0;
  let inserted = 0;
  let applied = 0;
  let projected = 0;
  for (const ev of events) {
    const seq = Number(ev.seq || 0);
    if (seq > maxSeq) maxSeq = seq;
    const idempotencyKey = String(ev.idempotency_key || "");
    const eventType = String(ev.event_type || "");
    const entityId = String(ev.entity_id || "");
    const result = await query(
      `INSERT INTO intl_sync_inbox (company_id, branch_id, seq, event_type, entity_id, idempotency_key, event_data, source_created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::timestamptz)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING idempotency_key`,
      [companyId, branchId, seq, eventType, entityId, idempotencyKey, JSON.stringify(ev.event_data ?? {}), ev.created_at ?? null]
    );
    const wasInserted = Array.isArray(result.rows) && result.rows.length > 0;
    if (wasInserted) inserted += 1;

    // Draft domain-apply step 1: idempotent applied marker per idempotency key.
    const note = wasInserted ? "inbox_inserted" : "duplicate_skipped";
    const applyRes = await query(
      `INSERT INTO intl_sync_applied (idempotency_key, company_id, branch_id, event_type, entity_id, apply_status, apply_note)
       VALUES ($1,$2,$3,$4,$5,'recorded',$6)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING idempotency_key`,
      [idempotencyKey, companyId, branchId, eventType, entityId, note]
    );
    if (Array.isArray(applyRes.rows) && applyRes.rows.length > 0) applied += 1;

    // Draft domain-apply step 2: latest-state projection upsert (staging only).
    // Applied only for newly-inserted inbox rows; the seq guard makes any
    // replay/out-of-order application a no-op. Still NOT a write into Core
    // accounting/business tables — that mapping needs explicit schema review.
    if (wasInserted && eventType && entityId) {
      const payloadObj =
        ev.event_data && typeof ev.event_data === "object" ? (ev.event_data as Record<string, unknown>) : {};
      const isDeleted = payloadObj.deleted === true;
      const entityKind = eventType.split(".")[0] || eventType;
      const projRes = await query(
        `INSERT INTO intl_sync_projection (company_id, branch_id, entity_kind, entity_id, event_type, payload, deleted, source_seq)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8)
         ON CONFLICT (company_id, branch_id, entity_kind, entity_id)
         DO UPDATE SET event_type = EXCLUDED.event_type, payload = EXCLUDED.payload,
                       deleted = EXCLUDED.deleted, source_seq = EXCLUDED.source_seq, updated_at = now()
         WHERE EXCLUDED.source_seq > intl_sync_projection.source_seq
         RETURNING entity_id`,
        [companyId, branchId, entityKind, entityId, eventType, JSON.stringify(payloadObj), isDeleted, seq]
      );
      if (Array.isArray(projRes.rows) && projRes.rows.length > 0) projected += 1;
    }
  }

  return NextResponse.json({ ok: true, ackedSeq: maxSeq, received: events.length, inserted, applied, projected });
}
