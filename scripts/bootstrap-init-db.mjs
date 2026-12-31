/**
 * Database Bootstrap & Migration Runner
 * 
 * Purpose: Initializes database schemas and applies baseline migrations in order.
 * Safe for initial deployment and schema verification.
 * - If tables already exist (existing DB like Neon), skips backup.sql
 * - Continues on non-fatal errors (idempotent migrations)
 * 
 * Usage: node scripts/bootstrap-init-db.mjs
 */

import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { assertSafeWriteTarget, formatTargetLabel } from "./_lib/db-target-guard.mjs";
import { Client } from "pg";

const FILES = [
  "scripts/backup.sql",
  "scripts/init-chart-of-accounts.sql",
  "migrations/add_ai_alerts_table.sql",
  "migrations/add_google_oauth2_columns.sql",
  "migrations/add_google_drive_account_email.sql",
  "migrations/clear_legacy_google_oauth_credentials.sql",
  "migrations/add_issue_date_column.sql",
  "migrations/add_pp36_exempt_column.sql",
  "migrations/add_quotation_recurring_columns.sql",
  "migrations/add_companies_table.sql",
  // AUDIT license tier + is_audit flag (PRD: Micro-Business-Admin/docs/PRD-user-license-management.md)
  "migrations/mbs_core_add_audit_license.sql",
  "migrations/add_users_company_id_column.sql",
  "migrations/add_users_company_id_backfill.sql",
  "migrations/add_user_two_factor.sql",
  "migrations/add_users_terms_consent.sql",
  "migrations/add_password_reset_single_use.sql",
  "migrations/add_company_settings_table.sql",
  "migrations/add_company_settings_tenant_scope.sql",
  "migrations/add_company_module_settings_table.sql",
  "migrations/mbs_core_custom_field_defs.sql",
  "migrations/mbs_core_custom_field_values.sql",
  "migrations/add_contacts_contact_type_column.sql",
  "migrations/add_expenses_columns.sql",
  "migrations/add_payments_invoices_columns.sql",
  "migrations/add_recurring_billing_schema.sql",
  "migrations/add_company_tenant_scope.sql",
  "migrations/add_company_tenant_scope_quotations_expenses.sql",
  "migrations/add_company_tenant_scope_payment_vouchers.sql",
  "migrations/add_payment_no_column.sql",
  "migrations/add_payments_contact_id.sql",
  "migrations/add_payment_status_column.sql",
  "migrations/add_payment_wht_amount_column.sql",
  "migrations/add_journal_tenant_scope.sql",
  "migrations/add_items_services_table.sql",
  "migrations/add_products_cost_columns.sql",
  "migrations/add_payroll_entries_table.sql",
  "migrations/add_services_table.sql",
  "migrations/add_company_tenant_scope_master_tables.sql",
  "migrations/add_bridge_sync_log.sql",
  "migrations/add_bridge_sync_tenant_scope.sql",
  "migrations/add_bridge_credentials.sql",
  "migrations/add_intl_sync_tables.sql",
  "migrations/add_audit_logs_table.sql",
  "migrations/drop_module_links_active_company.sql",
  "migrations/fix_invoices_number_tenant_unique.sql",
  "migrations/add_billing_subscriptions.sql",
  "migrations/add_integration_webhook_idempotency.sql",
  "migrations/add_support_tables.sql",
  "migrations/add_support_group_and_permissions.sql",
  // Migrations under migrations/manual/ are intentionally NOT run by the
  // bootstrap runner: they change existing column types and require manual review.
  // Verify current types first with: node scripts/check-column-types.mjs
];
// Warning: migrations under migrations/manual/ are never run by this runner.
// They change existing column types and require manual review + owner approval.
const manualDir = "migrations/manual";
if (existsSync(manualDir)) {
  const manualFiles = readdirSync(manualDir).filter((f) => f.endsWith(".sql"));
  if (manualFiles.length > 0) {
    console.warn(`มี migration ที่ต้องรันมือ ${manualFiles.length} ไฟล์ (migrations/manual/) — ไม่รันโดย bootstrap`);
  }
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set in environment or .env.local");
  process.exit(1);
}

// Safety: refuse to touch a production DB unless explicitly allowed.
const target = assertSafeWriteTarget({
  confirm: process.env.CONFIRM_DB,
  databaseUrl: process.env.DATABASE_URL,
});
console.log(formatTargetLabel(target));

const client = new Client({ connectionString });
await client.connect();

// Detect if this is an existing database (skip backup.sql)
const { rows: existingTables } = await client.query(`
  SELECT EXISTS (
    SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='users'
  ) as has_users,
  EXISTS (
    SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='companies'
  ) as has_companies
`);
const isExistingDb = existingTables[0]?.has_users || existingTables[0]?.has_companies;

if (isExistingDb) {
  console.log("Existing database detected (users/companies exist) - will skip scripts/backup.sql");
}

let ok = 0;
let skipped = 0;
let failed = 0;

for (const f of FILES) {
  if (!existsSync(f)) {
    console.warn(`SKIP (not found) ${f}`);
    skipped++;
    continue;
  }
  
  // Skip backup.sql on existing databases
  if (isExistingDb && f === "scripts/backup.sql") {
    console.log(`SKIP  ${f} (existing database)`);
    skipped++;
    continue;
  }
  
  const sql = readFileSync(f, "utf8");
  try {
    await client.query(sql);
    console.log(`OK   ${f}`);
    ok++;
  } catch (e) {
    const errorMsg = e instanceof Error ? e.message : String(e);
    // Don't fail on "already exists" type errors
    if (errorMsg.includes("already exists") || errorMsg.includes("duplicate")) {
      console.log(`SKIP ${f} (already applied)\n     ${errorMsg.split('\n')[0]}`);
      skipped++;
    } else {
      console.error(`FAIL ${f}\n     ${errorMsg.split('\n')[0]}`);
      failed++;
    }
  }
}

console.log(`\nBootstrap summary: ${ok} ok, ${skipped} skipped, ${failed} failed / ${FILES.length} total`);
await client.end();
process.exit(failed > 0 ? 1 : 0);
