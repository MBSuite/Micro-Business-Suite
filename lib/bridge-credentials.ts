import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { query } from "@/lib/db";

/**
 * Per-company Bridge credentials.
 *
 * A Core admin issues one key per company; the merchant pastes it into the
 * module UI and the module stores it for that shop only. Keys are hashed at
 * rest, so leaking this table does not leak usable keys, and revoking one
 * company never affects another tenant.
 */

export const BRIDGE_KEY_PREFIX = "mbs_";

export type BridgeCredentialRow = {
  id: number;
  company_id: number;
  label: string | null;
  created_at: Date | string;
  revoked_at: Date | string | null;
};

export function hashBridgeKey(key: string): string {
  return createHash("sha256").update(String(key), "utf8").digest("hex");
}

export function generateBridgeKey(): string {
  return BRIDGE_KEY_PREFIX + randomBytes(24).toString("base64url");
}

function bearerToken(request: Request): string {
  const authorization = request.headers.get("authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  return match?.[1]?.trim() || "";
}

/** Resolves the caller from a per-company Bridge key. Returns null when the
 * request has no key or the key is unknown/revoked. */
export async function resolveBridgeCredential(
  request: Request
): Promise<{ companyId: number } | null> {
  const key = bearerToken(request);
  if (!key) return null;
  const { rows } = await query(
    `SELECT company_id FROM bridge_credentials
     WHERE key_hash = $1 AND revoked_at IS NULL
     LIMIT 1`,
    [hashBridgeKey(key)]
  );
  const companyId = Number(rows[0]?.company_id);
  return Number.isInteger(companyId) && companyId > 0 ? { companyId } : null;
}

export async function issueBridgeCredential(params: {
  companyId: number;
  label?: string | null;
  createdBy?: number | null;
}): Promise<{ id: number; key: string; companyId: number }> {
  const { companyId, label = null, createdBy = null } = params;
  const key = generateBridgeKey();
  const { rows } = await query(
    `INSERT INTO bridge_credentials (company_id, key_hash, label, created_by)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [companyId, hashBridgeKey(key), label, createdBy]
  );
  return { id: Number(rows[0].id), key, companyId };
}

export async function listBridgeCredentials(companyId: number): Promise<BridgeCredentialRow[]> {
  const { rows } = await query(
    `SELECT id, company_id, label, created_at, revoked_at
     FROM bridge_credentials
     WHERE company_id = $1
     ORDER BY created_at DESC`,
    [companyId]
  );
  return rows as BridgeCredentialRow[];
}

/** Revokes one key, scoped to its company so an admin cannot revoke another
 * tenant's key by guessing an id. */
export async function revokeBridgeCredential(id: number, companyId: number): Promise<boolean> {
  const { rowCount } = await query(
    `UPDATE bridge_credentials
     SET revoked_at = NOW()
     WHERE id = $1 AND company_id = $2 AND revoked_at IS NULL`,
    [id, companyId]
  );
  return (rowCount ?? 0) > 0;
}

/** Constant-time comparison helper for callers that compare keys directly. */
export function safeKeyEqual(a: string, b: string): boolean {
  const aa = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}
