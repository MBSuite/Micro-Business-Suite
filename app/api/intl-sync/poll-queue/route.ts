import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import pool, { query } from "@/lib/db";
import { authenticateIntlBranch } from "@/lib/intl-sync/gateway-auth";

export const dynamic = "force-dynamic";

const DEFAULT_BATCH_SIZE = 100;
const MAX_BATCH_SIZE = 500;
const LEASE_SECONDS = 300;

export async function POST(request: Request) {
  if (process.env.INTL_SYNC_HUB_ENABLED !== "true" || process.env.INTL_SYNC_MTLS_GATEWAY_ENABLED !== "true") {
    return NextResponse.json({ error: "not_enabled" }, { status: 404 });
  }

  const rawBody = await request.text();
  const auth = await authenticateIntlBranch({
    headers: request.headers,
    method: request.method,
    pathname: new URL(request.url).pathname,
    rawBody,
  });
  if (!auth.ok) return NextResponse.json({ error: auth.reason }, { status: auth.status });

  if (rawBody.length > 0) {
    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: "invalid_json" }, { status: 400 });
    }
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length > 0) {
      return NextResponse.json({ error: "invalid_request" }, { status: 400 });
    }
  }

  const rawBatch = process.env.INTL_SYNC_MAX_BATCH_EVENTS;
  const configuredBatch = rawBatch ? Number(rawBatch) : DEFAULT_BATCH_SIZE;
  if (!Number.isInteger(configuredBatch) || configuredBatch < 1 || configuredBatch > MAX_BATCH_SIZE) {
    return NextResponse.json({ error: "invalid_batch_configuration" }, { status: 503 });
  }
  const maxEvents = configuredBatch;
  const now = new Date();
  const leaseId = randomUUID();

  const client = await pool.connect();
  let queue: {
    id: string;
    after_seq: string | number;
    max_events: number;
    lease_expires_at: Date;
  } | null = null;
  try {
    await client.query("BEGIN");
    const branchResult = await client.query<{ last_acked_seq: string | number }>(
      `SELECT last_acked_seq FROM intl_sync_branches
       WHERE branch_id = $1 AND status = 'active' FOR UPDATE`,
      [auth.branch.branchId]
    );
    if (!branchResult.rows[0]) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "branch_inactive" }, { status: 401 });
    }

    await client.query(
      `DELETE FROM intl_sync_pull_queue
       WHERE branch_id = $1 AND status IN ('completed', 'expired')
         AND created_at < $2::timestamptz - interval '30 days'`,
      [auth.branch.branchId, now]
    );
    await client.query(
      `UPDATE intl_sync_pull_queue SET status = 'expired'
       WHERE branch_id = $1 AND status = 'leased' AND lease_expires_at <= $2`,
      [auth.branch.branchId, now]
    );
    const active = await client.query<{
      id: string;
      after_seq: string | number;
      max_events: number;
      lease_expires_at: Date;
    }>(
      `SELECT id, after_seq, max_events, lease_expires_at FROM intl_sync_pull_queue
       WHERE branch_id = $1 AND status = 'leased' AND lease_expires_at > $2
       ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [auth.branch.branchId, now]
    );
    if (active.rows[0]) {
      const renewed = await client.query<{
        id: string;
        after_seq: string | number;
        max_events: number;
        lease_expires_at: Date;
      }>(
        `UPDATE intl_sync_pull_queue SET lease_expires_at = $2
         WHERE id = $1 AND status = 'leased'
         RETURNING id, after_seq, max_events, lease_expires_at`,
        [active.rows[0].id, new Date(now.getTime() + LEASE_SECONDS * 1000)]
      );
      queue = renewed.rows[0] ?? active.rows[0];
    } else {
      const afterSeq = Number(branchResult.rows[0].last_acked_seq) + 1;
      const created = await client.query<{
        id: string;
        after_seq: string | number;
        max_events: number;
        lease_expires_at: Date;
      }>(
        `INSERT INTO intl_sync_pull_queue (id, branch_id, after_seq, max_events, status, lease_expires_at)
         VALUES ($1, $2, $3, $4, 'leased', $5)
         RETURNING id, after_seq, max_events, lease_expires_at`,
        [leaseId, auth.branch.branchId, afterSeq, maxEvents, new Date(now.getTime() + LEASE_SECONDS * 1000)]
      );
      queue = created.rows[0];
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  if (!queue) throw new Error("Unable to lease INTL sync queue");
  await query(
    `UPDATE intl_sync_branches SET updated_at = now() WHERE branch_id = $1`,
    [auth.branch.branchId]
  );
  return NextResponse.json({
    queueId: queue.id,
    branchId: auth.branch.branchId,
    companyId: auth.branch.companyId,
    afterSeq: Number(queue.after_seq),
    maxEvents: queue.max_events,
    leaseExpiresAt: new Date(queue.lease_expires_at).toISOString(),
    pollAfterMs: 5_000,
  }, { headers: { "cache-control": "no-store" } });
}
