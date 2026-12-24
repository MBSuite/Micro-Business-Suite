/* eslint-disable @typescript-eslint/no-explicit-any */
import { Pool } from "pg";

// Read-only DB connection for affiliate/shop-scope reads (Phase B).
// Uses MBA-provided role (mbs_core_ro) against view core_linked_shops only.
// MUST NOT fall back to DATABASE_URL/POSTGRES_URL (main Core role).

const roUrl = process.env.SHOP_RO_DATABASE_URL;

const connectionUrl = roUrl ? new URL(roUrl) : null;
const sslMode = connectionUrl?.searchParams.get("sslmode") || "require";
if (connectionUrl) connectionUrl.searchParams.delete("sslmode");

const ssl = sslMode === "disable" ? false : { rejectUnauthorized: true };

const roPool = connectionUrl
  ? new Pool({
      connectionString: connectionUrl.toString(),
      ssl,
      max: 2,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 5000,
      allowExitOnIdle: true,
    })
  : null;

export function hasShopRoDatabaseUrl(): boolean {
  return Boolean(roUrl);
}

export async function queryReadOnly(text: string, params?: any[]) {
  if (!roPool) {
    throw new Error(
      "SHOP_RO_DATABASE_URL is not configured. Configure read-only Core shop view role (mbs_core_ro) before using linked-shop RO queries."
    );
  }
  return roPool.query(text, params);
}

export default roPool;
