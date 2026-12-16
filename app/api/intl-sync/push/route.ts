import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import pool, { query } from "@/lib/db";
import { applyBridgeSyncEvent } from "@/lib/bridge-apply";
import { authenticateIntlBranch } from "@/lib/intl-sync/gateway-auth";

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
 * Domain-apply (Option A, chosen 2026-12-14): order.paid is applied through
 * the shared Bridge service (lib/bridge-apply.ts) — same invoice/payment/
 * journal treatment as POST /api/bridge/sync. VAT treatment unchanged here;
 * the tax redesign is scheduled separately (after 2026-12-17).
 * Gated by INTL_SYNC_APPLY_ENABLED=true. Core company resolution:
 * INTL_SYNC_COMPANY_MAP="branch=companyId,..." wins; body company is only
 * honored when INTL_SYNC_APPLY_ALLOW_BODY_COMPANY=true (PoC convenience).
 */
function resolveApplyCompanyId(branchId: string, bodyCompanyId: string): number | null {
  const map = new Map<string, number>();
  for (const part of String(process.env.INTL_SYNC_COMPANY_MAP || "").split(",")) {
    const [k, v] = part.split("=").map((s) => s.trim());
    const n = Number(v);
    if (k && Number.isInteger(n) && n >= 1) map.set(k, n);
  }
  const mapped = map.get(branchId);
  if (mapped) return mapped;
  if (process.env.INTL_SYNC_APPLY_ALLOW_BODY_COMPANY === "true") {
    const n = Number(bodyCompanyId);
    if (Number.isInteger(n) && n >= 1) return n;
  }
  return null;
}

function payloadRecord(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object") return raw as Record<string, unknown>;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
function toBridgeOrderPaidData(payload: Record<string, unknown>, entityId: string): Record<string, any> {
  const rawItems = Array.isArray(payload.items) ? payload.items : [];
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const items = rawItems.map((it: any) => {
    // Core invoice_items.product_id is integer; FNB ids are UUIDs. Only
    // pass through positive-integer ids — the name still lands in description.
    const rawPid = it?.product_id ?? it?.productId ?? null;
    const pidNum = Number(rawPid);
    return {
      product_id: Number.isInteger(pidNum) && pidNum >= 1 ? pidNum : null,
      product_name: it?.product_name ?? it?.productName ?? it?.description ?? "item",
      price: Number(it?.price || 0),
      qty: Number(it?.qty || 0),
    };
  });
  return {
    order_id: payload.order_id ?? payload.orderId ?? entityId,
    total: payload.total ?? payload.amount,
    payment_method: payload.payment_method ?? payload.method ?? "cash",
    paid_at: payload.paid_at ?? payload.paidAt ?? null,
    table_number: payload.table_number ?? payload.tableNumber ?? null,
    items,
  };
}

async function upsertApplyMarker(input: {
  idempotencyKey: string;
  companyId: string;
  branchId: string;
  eventType: string;
  entityId: string;
  status: string;
  note: string;
}) {
  await query(
    `INSERT INTO intl_sync_applied (idempotency_key, company_id, branch_id, event_type, entity_id, apply_status, apply_note)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (idempotency_key) DO UPDATE
       SET apply_status = EXCLUDED.apply_status, apply_note = EXCLUDED.apply_note`,
    [input.idempotencyKey, input.companyId, input.branchId, input.eventType, input.entityId, input.status, input.note]
  );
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

  const rawBody = await req.text();
  if (Buffer.byteLength(rawBody, "utf8") > 2 * 1024 * 1024) {
    return NextResponse.json({ error: "request_too_large" }, { status: 413 });
  }
  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  const body = parsedBody as {
    companyId?: string; branchId?: string;
    queueId?: string;
    events?: Array<{ seq: number; event_type: string; entity_id: string; idempotency_key: string; event_data: unknown; created_at?: string }>;
  };
  const managedMode = process.env.INTL_SYNC_MTLS_GATEWAY_ENABLED === "true";
  let companyId = String(body.companyId || "");
  let branchId = String(body.branchId || "");
  const token = req.headers.get("x-branch-sync-token") || "";
  let queueId = "";
  let queue: { after_seq: string | number; max_events: number } | null = null;
  if (managedMode) {
    const auth = await authenticateIntlBranch({
      headers: req.headers,
      method: req.method,
      pathname: new URL(req.url).pathname,
      rawBody,
    });
    if (!auth.ok) return NextResponse.json({ error: auth.reason }, { status: auth.status });
    if ((branchId && branchId !== auth.branch.branchId) || (companyId && companyId !== auth.branch.companyId)) {
      return NextResponse.json({ error: "branch_scope_mismatch" }, { status: 403 });
    }
    companyId = auth.branch.companyId;
    branchId = auth.branch.branchId;
    queueId = String(body.queueId || "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(queueId)) {
      return NextResponse.json({ error: "queue_required" }, { status: 400 });
    }
    const queueResult = await pool.query<{ after_seq: string | number; max_events: number }>(
      `SELECT after_seq, max_events FROM intl_sync_pull_queue
       WHERE id = $1::uuid AND branch_id = $2 AND status = 'leased' AND lease_expires_at > now()`,
      [queueId, branchId]
    );
    queue = queueResult.rows[0] ?? null;
    if (!queue) return NextResponse.json({ error: "queue_not_leased" }, { status: 409 });
  } else {
    if (process.env.INTL_SYNC_ALLOW_LEGACY_TOKEN !== "true") {
      return NextResponse.json({ error: "managed_sync_required" }, { status: 503 });
    }
    const expected = process.env.INTL_SYNC_BRANCH_TOKEN || "";
    if (!expected || !tokenMatches(token, expected)) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    if (isRateLimited(token)) {
      return NextResponse.json({ error: "rate_limited" }, { status: 429 });
    }
  }

  const events = Array.isArray(body.events) ? body.events : [];
  if (!companyId || !branchId || (events.length === 0 && !managedMode)) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  if (body.events !== undefined && !Array.isArray(body.events)) {
    return NextResponse.json({ error: "events_must_be_array" }, { status: 400 });
  }
  if (events.some((event) =>
    !event ||
    typeof event !== "object" ||
    !Number.isSafeInteger(Number(event.seq)) ||
    Number(event.seq) < 1 ||
    typeof event.event_type !== "string" ||
    event.event_type.length < 1 ||
    event.event_type.length > 100 ||
    typeof event.entity_id !== "string" ||
    event.entity_id.length < 1 ||
    event.entity_id.length > 200 ||
    typeof event.idempotency_key !== "string" ||
    event.idempotency_key.length < 1 ||
    event.idempotency_key.length > 300
  )) {
    return NextResponse.json({ error: "invalid_event" }, { status: 400 });
  }
  const maxEvents = Math.min(MAX_BATCH_EVENTS, queue?.max_events ?? MAX_BATCH_EVENTS);
  if (events.length > maxEvents) {
    return NextResponse.json({ error: "batch_too_large", max: maxEvents }, { status: 413 });
  }
  if (queue && events.some((event) => !Number.isSafeInteger(Number(event.seq)) || Number(event.seq) < Number(queue!.after_seq))) {
    return NextResponse.json({ error: "event_before_queue_cursor" }, { status: 400 });
  }
  if (queue && events.some((event, index) => index > 0 && Number(event.seq) <= Number(events[index - 1].seq))) {
    return NextResponse.json({ error: "events_not_in_sequence_order" }, { status: 400 });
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
  // tables). One row per (company, branch, entity kind, entity).
  // P3 owner decision (2026-12-17): merge master data by the payload `version`
  // (newest branch write wins) instead of arrival order; equal or missing
  // versions fall back to the source seq guard. Tombstones keep deleted=true.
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

  const applyEnabled = process.env.INTL_SYNC_APPLY_ENABLED === "true";
  let ackedSeq = 0;
  let inserted = 0;
  let applied = 0;
  let projected = 0;
  let bridgeApplied = 0;
  let applyFailed = false;
  let failedSeq: number | null = null;
  for (const ev of events) {
    const seq = Number(ev.seq || 0);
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
    const payloadObj = payloadRecord(ev.event_data);

    let completed = true;
    let justBridgeApplied = false;

    if (applyEnabled && eventType === "order.paid") {
      // Domain-apply via shared Bridge service. Attempt when newly inserted,
      // or when a previous attempt failed (marker status != 'applied') so a
      // redelivery retries instead of being skipped as a plain duplicate.
      let needApply = wasInserted;
      if (!wasInserted) {
        const st = await query(
          `SELECT apply_status FROM intl_sync_applied WHERE idempotency_key = $1 LIMIT 1`,
          [idempotencyKey]
        );
        needApply = st.rows.length === 0 || st.rows[0].apply_status !== "applied";
      }
      if (needApply) {
        const orderId = String(payloadObj.order_id ?? payloadObj.orderId ?? entityId);
        const applyCompanyId = resolveApplyCompanyId(branchId, companyId);
        let failNote: string | null = null;
        if (!applyCompanyId) {
          failNote = "company_not_mapped: set INTL_SYNC_COMPANY_MAP (branch=coreCompanyId)";
        } else {
          // Canonical FNB bridge key so the same order dedupes across both paths.
          const res = await applyBridgeSyncEvent({
            event: "order.paid",
            idempotencyKey: `fnb:order.paid:${orderId}`,
            companyId: applyCompanyId,
            data: toBridgeOrderPaidData(payloadObj, entityId),
          });
          if (res.ok) {
            justBridgeApplied = true;
            bridgeApplied += 1;
            await upsertApplyMarker({
              idempotencyKey, companyId, branchId, eventType, entityId,
              status: "applied",
              note: `bridge sync_id=${res.syncId ?? "idempotent"}`,
            });
            applied += 1;
          } else {
            failNote = `${res.status}: ${res.error}`;
          }
        }
        if (failNote) {
          await upsertApplyMarker({
            idempotencyKey, companyId, branchId, eventType, entityId,
            status: "failed",
            note: failNote,
          }).catch(() => {});
          applyFailed = true;
          failedSeq = seq;
          completed = false;
          break; // do not ack this or later seqs; sync-agent will redeliver
        }
      }
    } else {
      // Non-domain-apply events (or apply disabled): idempotent marker only.
      const note = wasInserted ? "inbox_inserted" : "duplicate_skipped";
      const applyRes = await query(
        `INSERT INTO intl_sync_applied (idempotency_key, company_id, branch_id, event_type, entity_id, apply_status, apply_note)
         VALUES ($1,$2,$3,$4,$5,'recorded',$6)
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING idempotency_key`,
        [idempotencyKey, companyId, branchId, eventType, entityId, note]
      );
      if (Array.isArray(applyRes.rows) && applyRes.rows.length > 0) applied += 1;
    }

    // Latest-state projection upsert (staging). Seq guard makes replay a no-op.
    if (completed && eventType && entityId && (wasInserted || justBridgeApplied)) {
      const isDeleted = payloadObj.deleted === true;
      const entityKind = eventType.split(".")[0] || eventType;
      const projRes = await query(
        `INSERT INTO intl_sync_projection (company_id, branch_id, entity_kind, entity_id, event_type, payload, deleted, source_seq)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8)
         ON CONFLICT (company_id, branch_id, entity_kind, entity_id)
         DO UPDATE SET event_type = EXCLUDED.event_type, payload = EXCLUDED.payload,
                       deleted = EXCLUDED.deleted, source_seq = EXCLUDED.source_seq, updated_at = now()
         WHERE CASE
           WHEN (EXCLUDED.payload->>'version') ~ '^[0-9]+$'
            AND (intl_sync_projection.payload->>'version') ~ '^[0-9]+$'
           THEN (EXCLUDED.payload->>'version')::bigint > (intl_sync_projection.payload->>'version')::bigint
             OR ((EXCLUDED.payload->>'version')::bigint = (intl_sync_projection.payload->>'version')::bigint
                 AND EXCLUDED.source_seq > intl_sync_projection.source_seq)
           ELSE EXCLUDED.source_seq > intl_sync_projection.source_seq
         END
         RETURNING entity_id`,
        [companyId, branchId, entityKind, entityId, eventType, JSON.stringify(payloadObj), isDeleted, seq]
      );
      if (Array.isArray(projRes.rows) && projRes.rows.length > 0) projected += 1;
    }

    if (completed) ackedSeq = seq;
  }

  if (managedMode) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const completed = !applyFailed && (events.length === 0 || ackedSeq === Number(events[events.length - 1].seq));
      const updatedQueue = await client.query(
        `UPDATE intl_sync_pull_queue
         SET acked_seq = $2, status = CASE WHEN $3 THEN 'completed' ELSE status END,
             completed_at = CASE WHEN $3 THEN now() ELSE completed_at END
         WHERE id = $1::uuid AND branch_id = $4 AND status = 'leased' AND lease_expires_at > now()
         RETURNING id`,
        [queueId, ackedSeq || null, completed, branchId]
      );
      if (!updatedQueue.rows.length) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "queue_expired" }, { status: 409 });
      }
      if (ackedSeq > 0) {
        await client.query(
          `UPDATE intl_sync_branches SET last_acked_seq = GREATEST(last_acked_seq, $2), updated_at = now()
           WHERE branch_id = $1`,
          [branchId, ackedSeq]
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  return NextResponse.json({
    ok: true,
    ackedSeq,
    received: events.length,
    inserted,
    applied,
    projected,
    applyEnabled,
    bridgeApplied,
    ...(applyFailed ? { applyFailed: true, failedSeq } : {}),
  });
}
