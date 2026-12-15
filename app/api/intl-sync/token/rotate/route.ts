import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateIntlBranch, createBranchToken, hashBranchToken } from "@/lib/intl-sync/gateway-auth";

export const dynamic = "force-dynamic";

const DEFAULT_GRACE_HOURS = 24;

export async function POST(request: Request) {
  if (process.env.INTL_SYNC_HUB_ENABLED !== "true" || process.env.INTL_SYNC_MTLS_GATEWAY_ENABLED !== "true") {
    return NextResponse.json({ error: "not_enabled" }, { status: 404 });
  }
  const rawBody = await request.text();
  if (rawBody && rawBody !== "{}") return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  const auth = await authenticateIntlBranch({
    headers: request.headers,
    method: request.method,
    pathname: new URL(request.url).pathname,
    rawBody,
  });
  if (!auth.ok) return NextResponse.json({ error: auth.reason }, { status: auth.status });
  if (auth.branch.tokenSlot !== "current") {
    return NextResponse.json({ error: "current_token_required" }, { status: 403 });
  }

  const token = createBranchToken();
  const currentToken = request.headers.get("x-branch-sync-token") || "";
  const rawGraceHours = process.env.INTL_SYNC_TOKEN_ROTATION_GRACE_HOURS;
  const graceHours = rawGraceHours ? Number(rawGraceHours) : DEFAULT_GRACE_HOURS;
  if (!Number.isInteger(graceHours) || graceHours < 1 || graceHours > 168) {
    return NextResponse.json({ error: "invalid_rotation_configuration" }, { status: 503 });
  }
  const expiresAt = new Date(Date.now() + graceHours * 60 * 60 * 1000);
  const result = await query(
    `UPDATE intl_sync_branches
     SET token_next_hash = $2, token_next_expires_at = $3, updated_at = now()
     WHERE branch_id = $1 AND status = 'active'
       AND token_current_hash = $4
       AND (token_next_hash IS NULL OR token_next_expires_at <= now())
     RETURNING branch_id`,
    [auth.branch.branchId, hashBranchToken(token), expiresAt, hashBranchToken(currentToken)]
  );
  if (!result.rows.length) {
    return NextResponse.json({ error: "rotation_already_pending" }, { status: 409 });
  }

  return NextResponse.json(
    { branchId: auth.branch.branchId, nextToken: token, expiresAt: expiresAt.toISOString() },
    { headers: { "cache-control": "no-store", pragma: "no-cache" } }
  );
}
