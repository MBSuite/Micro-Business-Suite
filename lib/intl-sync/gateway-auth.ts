import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import pool, { query } from "@/lib/db";

const MAX_GATEWAY_SKEW_MS = 60_000;

export type GatewayProof =
  | { ok: true; branchId: string; fingerprint: string }
  | { ok: false; reason: "not_configured" | "invalid_headers" | "timestamp_out_of_window" | "signature_mismatch" };

export function signGatewayRequest(input: {
  secret: string;
  timestamp: string;
  method: string;
  pathname: string;
  branchId: string;
  fingerprint: string;
  rawBody: string;
}): string {
  const canonical = `${input.timestamp}\n${input.method}\n${input.pathname}\n${input.branchId}\n${input.fingerprint}\n${input.rawBody}`;
  return createHmac("sha256", input.secret).update(canonical).digest("hex");
}

export function verifyGatewayProof(input: {
  headers: Headers;
  method: string;
  pathname: string;
  rawBody: string;
  secret?: string;
  nowMs?: number;
}): GatewayProof {
  const secret = input.secret || process.env.INTL_SYNC_GATEWAY_SECRET || "";
  if (secret.length < 32) return { ok: false, reason: "not_configured" };

  const branchId = input.headers.get("x-intl-gateway-branch") || "";
  const fingerprint = (input.headers.get("x-intl-gateway-fingerprint") || "").toLowerCase();
  const timestamp = input.headers.get("x-intl-gateway-timestamp") || "";
  const signature = input.headers.get("x-intl-gateway-signature") || "";
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(branchId) || !/^[a-f0-9]{64}$/.test(fingerprint) || !/^\d{13}$/.test(timestamp) || !/^[a-f0-9]{64}$/.test(signature)) {
    return { ok: false, reason: "invalid_headers" };
  }
  if (Math.abs((input.nowMs ?? Date.now()) - Number(timestamp)) > MAX_GATEWAY_SKEW_MS) {
    return { ok: false, reason: "timestamp_out_of_window" };
  }

  const expected = Buffer.from(signGatewayRequest({
    secret,
    timestamp,
    method: input.method,
    pathname: input.pathname,
    branchId,
    fingerprint,
    rawBody: input.rawBody,
  }), "hex");
  const provided = Buffer.from(signature, "hex");
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return { ok: false, reason: "signature_mismatch" };
  }
  return { ok: true, branchId, fingerprint };
}

export interface AuthenticatedIntlBranch {
  branchId: string;
  companyId: string;
  fingerprint: string;
  tokenSlot: "current" | "next";
}

export type BranchAuthResult =
  | { ok: true; branch: AuthenticatedIntlBranch }
  | { ok: false; status: 401 | 403 | 503; reason: string };

function equalHash(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

export function hashBranchToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export async function authenticateIntlBranch(input: {
  headers: Headers;
  method: string;
  pathname: string;
  rawBody: string;
  now?: Date;
}): Promise<BranchAuthResult> {
  if (process.env.INTL_SYNC_MTLS_GATEWAY_ENABLED !== "true") {
    return { ok: false, status: 503, reason: "mtls_gateway_not_enabled" };
  }

  const proof = verifyGatewayProof({
    headers: input.headers,
    method: input.method,
    pathname: input.pathname,
    rawBody: input.rawBody,
  });
  if (!proof.ok) return { ok: false, status: proof.reason === "not_configured" ? 503 : 401, reason: proof.reason };

  const token = input.headers.get("x-branch-sync-token") || "";
  if (!token || token.length > 512) return { ok: false, status: 401, reason: "invalid_branch_token" };
  const tokenHash = hashBranchToken(token);
  const now = input.now ?? new Date();
  const branchResult = await pool.query<{
    branch_id: string;
    company_id: string;
    certificate_fingerprint: string;
    token_current_hash: string;
    token_next_hash: string | null;
    token_next_expires_at: Date | null;
    status: string;
  }>(
    `SELECT branch_id, company_id, certificate_fingerprint, token_current_hash,
            token_next_hash, token_next_expires_at, status
     FROM intl_sync_branches WHERE branch_id = $1 LIMIT 1`,
    [proof.branchId]
  );
  const branch = branchResult.rows[0];
  if (!branch || branch.status !== "active") return { ok: false, status: 401, reason: "branch_inactive" };
  if (branch.certificate_fingerprint.toLowerCase() !== proof.fingerprint) {
    return { ok: false, status: 403, reason: "certificate_branch_mismatch" };
  }

  let tokenSlot: "current" | "next" | null = null;
  if (equalHash(tokenHash, branch.token_current_hash)) tokenSlot = "current";
  else if (
    branch.token_next_hash &&
    branch.token_next_expires_at &&
    new Date(branch.token_next_expires_at).getTime() > now.getTime() &&
    equalHash(tokenHash, branch.token_next_hash)
  ) tokenSlot = "next";
  if (!tokenSlot) return { ok: false, status: 401, reason: "invalid_branch_token" };

  await query("UPDATE intl_sync_branches SET last_seen_at = now() WHERE branch_id = $1", [proof.branchId]);
  return {
    ok: true,
    branch: {
      branchId: branch.branch_id,
      companyId: branch.company_id,
      fingerprint: proof.fingerprint,
      tokenSlot,
    },
  };
}

export function createBranchToken(): string {
  return randomBytes(32).toString("base64url");
}
