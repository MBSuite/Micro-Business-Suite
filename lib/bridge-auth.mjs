import { timingSafeEqual } from "node:crypto";

function safeEqual(a, b) {
  const aa = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}

function getBearer(request) {
  const authorization = request.headers.get("authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  return match?.[1]?.trim() || "";
}

/** @param {Request} request @param {string | undefined} configuredToken */
export function hasBridgeServiceToken(request, configuredToken) {
  const providedToken = getBearer(request);
  if (!providedToken) return false;
  if (configuredToken && safeEqual(providedToken, configuredToken)) return true;
  const mapped = resolveBridgeIdentity(request);
  return Boolean(mapped?.ok);
}

/**
 * Resolve the tenant for a bridge sync. A shared service token without a
 * tenant mapping is never allowed to select a tenant from the request body.
 * @param {{ ok: true, companyId: number } | { ok: false, error: string } | null} identity
 * @param {{ companyId: number } | null} credential
 * @param {number | string | null | undefined} bodyCompanyId
 * @returns {{ ok: true, companyId: number } | { ok: false, status: 403 | 500, error: string }}
 */
export function resolveBridgeCompany(identity, credential, bodyCompanyId) {
  if (identity?.ok === false) {
    return { ok: false, status: 500, error: identity.error || "Invalid bridge token mapping" };
  }

  const companyId = credential?.companyId ?? (identity?.ok ? identity.companyId : null);
  if (!companyId) {
    return {
      ok: false,
      status: 403,
      error: "Bridge token is not tenant-mapped. Configure MBS_BRIDGE_TOKEN_MAP; shared-token body company_id is disabled (SEC-02).",
    };
  }

  if (bodyCompanyId && Number(bodyCompanyId) !== companyId) {
    return {
      ok: false,
      status: 403,
      error: credential
        ? "company_id does not match bridge key"
        : "company_id does not match bridge token mapping",
    };
  }

  return { ok: true, companyId };
}

/**
 * Resolve bridge identity from MBS_BRIDGE_TOKEN_MAP.
 * Format: JSON object { "token": 1 } or { "token": {"companyId":1,"module":"fnb"} }
 * Tokens are test/mock-safe; real production tokens should be set only at deploy time.
 * @param {Request} request
 * @returns {{ ok: true, companyId: number, module: string } | { ok: false, error: string } | null}
 */
export function resolveBridgeIdentity(request) {
  const providedToken = getBearer(request);
  if (!providedToken) return null;
  const raw = process.env.MBS_BRIDGE_TOKEN_MAP || "";
  if (!raw) return null;
  let map;
  try {
    map = JSON.parse(raw);
  } catch {
    return { ok: false, error: "Invalid MBS_BRIDGE_TOKEN_MAP" };
  }
  for (const [token, value] of Object.entries(map || {})) {
    if (!safeEqual(providedToken, token)) continue;
    const companyId = typeof value === "number" ? value : Number(value?.companyId);
    const moduleName = typeof value === "object" && value ? String(value.module || "") : "";
    if (!Number.isInteger(companyId) || companyId <= 0) {
      return { ok: false, error: "Invalid bridge token mapping" };
    }
    return { ok: true, companyId, module: moduleName };
  }
  return null;
}
