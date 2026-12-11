import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MIGRATIONS_DIR = join(ROOT, "migrations");

// Parse: ALTER TABLE <table> ALTER COLUMN <col> TYPE ...
const ALTER_RE = /ALTER\s+TABLE\s+([a-zA-Z_][\w]*)\s+ALTER\s+COLUMN\s+([a-zA-Z_][\w]*)\s+TYPE\s+/gi;

function listSqlFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...listSqlFiles(full));
    else if (entry.endsWith(".sql")) out.push(full);
  }
  return out;
}

function normalizeSql(src) {
  return src.replace(/\s+/g, " ").toLowerCase();
}

function parseAlterItems(src) {
  const items = [];
  let m;
  const re = new RegExp(ALTER_RE.source, ALTER_RE.flags);
  while ((m = re.exec(src)) !== null) {
    items.push({ table: m[1], column: m[2], raw: m[0], index: m.index });
  }
  return items;
}

function hasGuardFor(src, table, column) {
  // Accept evidence when the same file contains an information_schema.columns guard
  // referencing both table and column (typical IF EXISTS pattern used in this repo).
  const norm = normalizeSql(src);
  const t = table.toLowerCase();
  const c = column.toLowerCase();
  // Require information_schema.columns + table_name ref + column_name ref + IF EXISTS nearby semantics
  const hasInfoSchema = norm.includes("information_schema.columns");
  const hasIfExists = /\bif\s+exists\b/i.test(src);
  const hasTable = norm.includes(`table_name='${t}'`) || norm.includes(`table_name = '${t}'`) || norm.includes(`"${t}"`) || norm.includes(` ${t} `);
  const hasColumn = norm.includes(`column_name='${c}'`) || norm.includes(`column_name = '${c}'`) || norm.includes(`"${c}"`) || norm.includes(` ${c} `);
  // Stronger: the specific pair appears in the same guard block
  const pairRe = new RegExp(
    `table_name\\s*=\\s*'${t}'[\\s\\S]{0,200}?column_name\\s*=\\s*'${c}'|column_name\\s*=\\s*'${c}'[\\s\\S]{0,200}?table_name\\s*=\\s*'${t}'`,
    "i",
  );
  return hasIfExists && hasInfoSchema && hasTable && hasColumn && pairRe.test(src);
}

// Find every `CREATE TABLE ... AS TABLE <table>` statement (literal or format())
// and return `{ name, index }` for each, so the position vs ALTER can be checked.
function findBackupCreateMatches(src, table) {
  const out = [];
  const t = table.toLowerCase();
  // Pattern A: CREATE TABLE [IF NOT EXISTS] <bak> AS TABLE <table>
  const reA = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-zA-Z_][\w]*)\s+AS\s+TABLE\s+([a-zA-Z_][\w]*)/gi;
  let m;
  while ((m = reA.exec(src)) !== null) {
    if (m[2].toLowerCase() === t) out.push({ name: m[1], index: m.index });
  }
  // Pattern B: '... %I AS TABLE %I', '<bak>', '<table>'
  const reB = /'CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?%I\s+AS\s+TABLE\s+%I'\s*,\s*'([a-zA-Z_][\w]*)'\s*,\s*'([a-zA-Z_][\w]*)'/gi;
  while ((m = reB.exec(src)) !== null) {
    if (m[2].toLowerCase() === t) out.push({ name: m[1], index: m.index });
  }
  return out;
}

function rollbackReferencesBackup(rollbackSrc, backupName, table, column) {
  if (!backupName) return false;
  const norm = normalizeSql(rollbackSrc);
  const hasBackup = norm.includes(backupName.toLowerCase());
  const hasTable = norm.includes(table.toLowerCase());
  const hasColumn = norm.includes(column.toLowerCase());
  return hasBackup && hasTable && hasColumn;
}

function findRollbackSources(sqlFiles, migrationRelPath) {
  // Pairing rules:
  // - explicit <name>_rollback.sql sibling
  // - or any *_rollback.sql in same directory that references the table/backup
  const dir = migrationRelPath.includes("/") ? migrationRelPath.slice(0, migrationRelPath.lastIndexOf("/")) : "";
  const base = migrationRelPath.replace(/\.sql$/i, "");
  const explicit = `${base}_rollback.sql`;
  const candidates = [];
  for (const f of sqlFiles) {
    const rel = f.rel;
    const inSameDir = (dir ? rel.startsWith(dir + "/") : !rel.includes("/"));
    if (!inSameDir) continue;
    if (rel.toLowerCase().endsWith("_rollback.sql")) candidates.push(f);
  }
  // Prefer explicit match first
  candidates.sort((a, b) => (a.rel === explicit ? -1 : b.rel === explicit ? 1 : a.rel.localeCompare(b.rel)));
  // Also include explicit even if not ending in _rollback in odd cases (none expected)
  return candidates;
}

/**
 * Validate migration safety for a set of SQL files.
 * @param {{rel:string, src:string}[]} sqlFiles - all sql files (relative paths)
 * @param {{manualDirPrefix?: string}} opts
 * @returns {string[]} violations
 */
export function validateMigrationSafety(sqlFiles, opts = {}) {
  const manualPrefix = opts.manualDirPrefix ?? "migrations/manual/";
  const violations = [];

  for (const file of sqlFiles) {
    const alters = parseAlterItems(file.src);
    if (alters.length === 0) continue;

    // Rule: ALTER COLUMN ... TYPE must not appear outside manual dir
    const inManual = file.rel.replace(/\\/g, "/").startsWith(manualPrefix) || file.rel.replace(/\\/g, "/").includes("/manual/");
    if (!inManual) {
      for (const a of alters) {
        violations.push(`${file.rel}: ALTER COLUMN ... TYPE นอก migrations/manual/ (${a.table}.${a.column})`);
      }
      continue;
    }

    const rollbackFiles = findRollbackSources(sqlFiles, file.rel);
    for (const a of alters) {
      const guardOk = hasGuardFor(file.src, a.table, a.column);
      const backups = findBackupCreateMatches(file.src, a.table);
      const backupOk = backups.length > 0;
      const backupName = backupOk ? backups[0].name : null;
      // Position rule: the backup `CREATE TABLE ... AS TABLE <table>` must appear before the ALTER in the same file
      const backupBeforeAlter = backups.some((b) => b.index < a.index);
      const rollbackOk = backupOk && rollbackFiles.some((rf) => rollbackReferencesBackup(rf.src, backupName, a.table, a.column));

      if (!guardOk) {
        violations.push(`${file.rel}: ${a.table}.${a.column} มี ALTER COLUMN ... TYPE แต่ไม่มี guard IF EXISTS + information_schema.columns อ้าง table/column เดียวกัน`);
      }
      if (!backupOk) {
        violations.push(`${file.rel}: ${a.table}.${a.column} มี ALTER COLUMN ... TYPE แต่ไม่มี CREATE TABLE ... AS TABLE ${a.table} (backup)`);
      }
      if (backupOk && !backupBeforeAlter) {
        violations.push(`${file.rel}: ${a.table}.${a.column} backup after ALTER (backup ${backupName} ต้องมีตำแหน่งก่อน ALTER — CREATE TABLE ... AS TABLE ${a.table} ต้องอยู่ก่อน ALTER)`);
      }
      if (backupOk && !rollbackOk) {
        violations.push(`${file.rel}: ${a.table}.${a.column} มี backup ${backupName} แต่ไม่มี rollback ใน migrations/manual/ ที่อ้าง backup/table/column เดียวกัน`);
      }
    }
  }

  return violations;
}

function loadSqlFilesFromDir(dir, root = dir) {
  return listSqlFiles(dir).map((full) => ({
    rel: relative(root, full).replace(/\\/g, "/"),
    src: readFileSync(full, "utf8"),
  }));
}

test("migration-safety: every ALTER COLUMN ... TYPE has per-ALTER guard + backup + rollback evidence", () => {
  const sqlFiles = loadSqlFilesFromDir(MIGRATIONS_DIR, ROOT);
  const violations = validateMigrationSafety(sqlFiles, { manualDirPrefix: "migrations/manual/" });
  assert.deepEqual(violations, [], `migration safety violations:\n${violations.join("\n")}`);
});

test("migration-safety: ไม่มี migration นอก migrations/manual/ ที่แก้ชนิดคอลัมน์", () => {
  const sqlFiles = loadSqlFilesFromDir(MIGRATIONS_DIR, ROOT);
  for (const f of sqlFiles) {
    const rel = f.rel.replace(/\\/g, "/");
    if (rel.startsWith("migrations/manual/")) continue;
    assert.equal(parseAlterItems(f.src).length, 0, `${rel} ต้องไม่มี ALTER COLUMN ... TYPE นอก migrations/manual/`);
  }
});

test("migration-safety: ไฟล์ fix_column_types ถูกย้ายไป migrations/manual/", () => {
  assert.equal(existsSync(join(ROOT, "migrations", "fix_column_types.sql")), false);
  assert.equal(existsSync(join(ROOT, "migrations", "fix_column_types_date_timestamp.sql")), false);
  assert.equal(existsSync(join(ROOT, "migrations", "manual", "fix_column_types.sql")), true);
  assert.equal(existsSync(join(ROOT, "migrations", "manual", "fix_column_types_date_timestamp.sql")), true);
  assert.equal(existsSync(join(ROOT, "migrations", "manual", "fix_column_types_rollback.sql")), true);
});

test("migration-safety: bootstrap-init-db.mjs ไม่ได้ระบุ migration แก้ชนิดคอลัมน์ใน FILES", () => {
  const src = readFileSync(join(ROOT, "scripts", "bootstrap-init-db.mjs"), "utf8");
  assert.ok(!src.includes('"migrations/fix_column_types.sql"'), "fix_column_types.sql ต้องไม่อยู่ใน FILES");
  assert.ok(!src.includes('"migrations/fix_column_types_date_timestamp.sql"'), "fix_column_types_date_timestamp.sql ต้องไม่อยู่ใน FILES");
  assert.ok(src.includes("migrations/manual/"), "ต้องมี comment อธิบายว่า migrations/manual/ ไม่รันโดย bootstrap");
});

test("migration-safety NEGATIVE: ALTER ... TYPE without backup must fail", () => {
  const dir = mkdtempSync(join(tmpdir(), "mbs-migsafe-"));
  const manual = join(dir, "migrations", "manual");
  mkdirSync(manual, { recursive: true });
  // Has guard + ALTER, but NO CREATE TABLE backup and NO rollback
  writeFileSync(join(manual, "bad_no_backup.sql"), `
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='expenses' AND column_name='expense_date'
               AND data_type IN ('character varying','text')) THEN
    EXECUTE 'ALTER TABLE expenses ALTER COLUMN expense_date TYPE DATE USING expense_date::date';
  END IF;
END $$;
`);
  const files = loadSqlFilesFromDir(join(dir, "migrations"), dir);
  const violations = validateMigrationSafety(files, { manualDirPrefix: "migrations/manual/" });
  assert.ok(violations.length > 0, "expected validator to fail");
  assert.ok(violations.some((v) => v.includes("expenses.expense_date") && v.includes("backup")), `violations: ${violations.join("\n")}`);
});

test("migration-safety NEGATIVE: backup exists but ALTER references different column must fail", () => {
  const dir = mkdtempSync(join(tmpdir(), "mbs-migsafe-"));
  const manual = join(dir, "migrations", "manual");
  mkdirSync(manual, { recursive: true });
  // Backup is for expenses table, guard references wrong column (amount) but ALTER changes expense_date
  writeFileSync(join(manual, "bad_wrong_column.sql"), `
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='expenses' AND column_name='amount'
               AND data_type IN ('character varying','text')) THEN
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I AS TABLE %I', 'expenses_bak_test', 'expenses');
    EXECUTE 'ALTER TABLE expenses ALTER COLUMN expense_date TYPE DATE USING expense_date::date';
  END IF;
END $$;
`);
  writeFileSync(join(manual, "bad_wrong_column_rollback.sql"), `
-- rollback mentions backup but column/table mismatch for the actual ALTER
SELECT 'expenses_bak_test expenses amount';
`);
  const files = loadSqlFilesFromDir(join(dir, "migrations"), dir);
  const violations = validateMigrationSafety(files, { manualDirPrefix: "migrations/manual/" });
  assert.ok(violations.length > 0, "expected validator to fail");
  assert.ok(
    violations.some((v) => v.includes("expense_date") && (v.includes("guard") || v.includes("rollback"))),
    `violations: ${violations.join("\n")}`,
  );
});

test("migration-safety NEGATIVE: backup after ALTER must fail (position rule)", () => {
  const dir = mkdtempSync(join(tmpdir(), "mbs-migsafe-"));
  const manual = join(dir, "migrations", "manual");
  mkdirSync(manual, { recursive: true });
  // ALTER ก่อน CREATE TABLE ... AS TABLE backup (ตำแหน่งผิด)
  writeFileSync(join(manual, "bad_backup_after_alter.sql"), `
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='expenses' AND column_name='expense_date'
               AND data_type IN ('character varying','text')) THEN
    EXECUTE 'ALTER TABLE expenses ALTER COLUMN expense_date TYPE DATE USING expense_date::date';
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I AS TABLE %I', 'expenses_bak_neg', 'expenses');
  END IF;
END $$;
`);
  const files = loadSqlFilesFromDir(join(dir, "migrations"), dir);
  const violations = validateMigrationSafety(files, { manualDirPrefix: "migrations/manual/" });
  assert.ok(violations.length > 0, "expected validator to fail");
  assert.ok(
    violations.some((v) => v.includes("expenses.expense_date") && v.includes("backup after ALTER")),
    `violations: ${violations.join("\n")}`,
  );
});

test("migration-safety POSITIVE: backup before ALTER passes (position rule)", () => {
  const dir = mkdtempSync(join(tmpdir(), "mbs-migsafe-"));
  const manual = join(dir, "migrations", "manual");
  mkdirSync(manual, { recursive: true });
  // backup ก่อน ALTER (ตำแหน่งถูกต้อง)
  writeFileSync(join(manual, "pos_backup_before_alter.sql"), `
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='expenses' AND column_name='expense_date'
               AND data_type IN ('character varying','text')) THEN
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I AS TABLE %I', 'expenses_bak_pos', 'expenses');
    EXECUTE 'ALTER TABLE expenses ALTER COLUMN expense_date TYPE DATE USING expense_date::date';
  END IF;
END $$;
`);
  writeFileSync(join(manual, "pos_backup_before_alter_rollback.sql"), `
-- rollback for pos_backup_before_alter
SELECT 'expenses_bak_pos' AS bak, 'expenses' AS tbl, 'expense_date' AS col;
`);
  const files = loadSqlFilesFromDir(join(dir, "migrations"), dir);
  const violations = validateMigrationSafety(files, { manualDirPrefix: "migrations/manual/" });
  assert.deepEqual(violations, [], `violations: ${violations.join("\n")}`);
});
