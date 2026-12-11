// Shared DB target guard for write-capable scripts.
//
// Purpose: prevent a script from accidentally connecting to (and writing to)
// a production database, e.g. when `.env.local` still points at a Neon
// production branch host.
//
// Rules (TASK-SAFETY-001):
// - `isProduction` = host starts with "ep-delicate-base-b31rx7ol" OR NODE_ENV=production
// - For a production target, `assertSafeWriteTarget()` throws unless
//   `process.env.ALLOW_PROD_WRITE === "1"` AND `confirm === <database name>`
// - Error/log output must never contain credentials or passwords —
//   the target is masked to `user@host/database`.

const PROD_HOST_PREFIX = "ep-delicate-base-b31rx7ol";

function safeDecodeComponent(component) {
  try {
    return decodeURIComponent(component);
  } catch {
    return component;
  }
}

/**
 * Resolve a database URL into a masked target description.
 * Never throws on a production URL — production detection is the caller's
 * decision (via assertSafeWriteTarget for write scripts).
 */
export function resolveDbTarget(url) {
  if (typeof url !== "string" || url.trim() === "") {
    throw new Error("DATABASE_URL is not set");
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Invalid DATABASE_URL");
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error(`Unsupported DATABASE_URL protocol: ${parsed.protocol}`);
  }
  const username = parsed.username ? safeDecodeComponent(parsed.username) : "postgres";
  const host = parsed.hostname;
  const database = (parsed.pathname || "/").replace(/^\//, "").replace(/\/$/, "");
  const isProduction = host.startsWith(PROD_HOST_PREFIX) || process.env.NODE_ENV === "production";
  return {
    username,
    host,
    database,
    isProduction,
    label: `${username}@${host}/${database}`,
  };
}

/**
 * Gate for scripts that write to the database.
 * Throws immediately (before any connection is made) when the target is
 * production and the explicit override has not been given:
 *   - ALLOW_PROD_WRITE=1 (env), and
 *   - confirm === <database name> (passed as `confirm`)
 */
export function assertSafeWriteTarget({ allowProd = false, confirm, databaseUrl } = {}) {
  // By default match `lib/db.ts`: POSTGRES_URL first, then DATABASE_URL.
  // Callers using `pg.Client` directly may pass their actual `databaseUrl`.
  // The production guard must inspect the URL that would actually be used.
  const actualDatabaseUrl = databaseUrl ?? (process.env.POSTGRES_URL || process.env.DATABASE_URL);
  const target = resolveDbTarget(actualDatabaseUrl);
  if (!target.isProduction) {
    return target;
  }
  const envGate = process.env.ALLOW_PROD_WRITE === "1";
  if (allowProd !== true && !envGate) {
    throw new Error(
      `Refusing to access production database target ${target.label}. ` +
      `Set DATABASE_URL to a non-production database, or set ALLOW_PROD_WRITE=1 and CONFIRM_DB=<database>.`
    );
  }
  if (confirm !== target.database) {
    throw new Error(
      `Refusing to access production database target ${target.label}: confirm mismatch. ` +
      `Set DATABASE_URL to a non-production database, or set ALLOW_PROD_WRITE=1 and CONFIRM_DB=<database> (expected "${target.database}").`
    );
  }
  return target;
}

/**
 * Format the one-line target print used by DB scripts:
 * `TARGET: user@host/database  (production|non-production)`
 */
export function formatTargetLabel(target) {
  return `TARGET: ${target.label}  (${target.isProduction ? "production" : "non-production"})`;
}
