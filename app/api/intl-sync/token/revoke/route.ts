import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateIntlBranch, hashBranchToken } from "@/lib/intl-sync/gateway-auth";

export const dynamic = "force-dynamic";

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

  const result = await query(
    `UPDATE intl_sync_branches
     SET status = 'revoked', revoked_at = now(), token_next_hash = NULL,
         token_next_expires_at = NULL, updated_at = now()
     WHERE branch_id = $1 AND status = 'active'
       AND (token_current_hash = $2 OR
         (token_next_hash = $2 AND token_next_expires_at > now()))
     RETURNING branch_id`,
    [auth.branch.branchId, hashBranchToken(request.headers.get("x-branch-sync-token") || "")]
  );
  if (!result.rows.length) {
    return NextResponse.json({ error: "branch_state_changed" }, { status: 409 });
  }
  return NextResponse.json({ ok: true, branchId: auth.branch.branchId, status: "revoked" }, {
    headers: { "cache-control": "no-store" },
  });
}
