import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
import { Client } from "pg";
import { assertSafeWriteTarget, formatTargetLabel } from "./_lib/db-target-guard.mjs";

const days = Math.max(30, parseInt(process.env.AUDIT_LOG_RETENTION_DAYS || "365", 10) || 365);
const apply = process.env.AUDIT_LOG_CLEANUP_APPLY === "1";

async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const target = await assertSafeWriteTarget(client);
    console.log(`[audit-cleanup] target=${formatTargetLabel(target)} retentionDays=${days} apply=${apply}`);
    const countRes = await client.query(
      `SELECT COUNT(*)::int AS c FROM audit_logs WHERE created_at < NOW() - ($1 || ' days')::interval`,
      [String(days)]
    );
    const count = countRes.rows[0]?.c || 0;
    console.log(`[audit-cleanup] rows_older_than_retention=${count}`);
    if (!apply) {
      console.log("[audit-cleanup] DRY RUN only. Set AUDIT_LOG_CLEANUP_APPLY=1 to delete.");
      return;
    }
    const del = await client.query(
      `DELETE FROM audit_logs WHERE created_at < NOW() - ($1 || ' days')::interval`,
      [String(days)]
    );
    console.log(`[audit-cleanup] deleted=${del.rowCount || 0}`);
  } finally {
    await client.end();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
