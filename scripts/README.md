# Micro Business Suite Scripts & Database Reference

⚠️ **ATTENTION ALL AI ASSISTANTS:**
This folder has been cleaned up to prevent confusion between legacy (Era 1) and modern (Era 2) architectures.

### 📜 Source of Truth
- **`CURRENT_SCHEMA_MASTER.sql`**: This is the ONLY file you should read to understand the current database structure. It includes all tables, modern entity linking (invoice_id, expense_id), and updated journaling logic.
- **`init-chart-of-accounts.sql`**: The standard Chart of Accounts used for double-entry bookkeeping.

### 🚀 Bootstrap & Automation Scripts
- **`bootstrap-init-db.mjs`**: Safe database initialization and migration runner. Executes base schemas and migrations in strict dependency order.
- **`bootstrap-seed-admin.mjs`**: Initial organization and superadmin seeder. Zero-leak design: never prints passwords to stdout/logs and respects environment configuration (`ADMIN_SEED_PASSWORD`).
- **`auto-backup.mjs`**: Automated database backup script with password hash redaction and Google Drive upload integration.

### 🚫 Rules:
1. **DO NOT** use any scripts ending in `.js` or legacy SQL files (most have been deleted).
2. **DO NOT** assume the old schema where debit/credit were separate columns for each total amount; we now use `debit_account_id` and `credit_account_id` pointing to the COA.
3. Always verify against `CURRENT_SCHEMA_MASTER.sql` before suggesting any database changes.
4. **DO NOT** commit unredacted credentials or printed password logs.

---
*Cleaned and maintained by the MBSuite developer team — last reviewed 2026-12-23*
