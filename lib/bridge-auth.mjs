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
 * SEC-02: legacy shared-token mode (no tenant mapping, company_id from body)
 * is disabled by default and must be explicitly opted in during migration only.
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} [env]
 */
export function isLegacyBridgeSharedTokenAllowed(env = process.env) {
  return env.MBS_BRIDGE_ALLOW_LEGACY_SHARED_TOKEN === "true";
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
