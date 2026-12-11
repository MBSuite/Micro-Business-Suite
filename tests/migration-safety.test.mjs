import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MIGRATIONS_DIR = join(ROOT, "migrations");

// Parse: ALTER TABLE [ONLY] [schema.]table ALTER [COLUMN] col TYPE|SET DATA TYPE ...
const ALTER_RE = /ALTER\s+TABLE\s+(?:ONLY\s+)?(?:([\w]+)\s*\.\s*)?([a-zA-Z_][\w]*)\s+ALTER\s+COLUMN\s+([a-zA-Z_][\w]*)\s+(TYPE|SET\s+DATA\s+TYPE)\s+/gi;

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

// Remove -- line comments and /* block */ comments, but keep string literals
// (single quotes, double quotes, and $$ ... $$ dollar-quoted blocks) intact.
function stripComments(src) {
  let out = "";
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === "-" && src[i + 1] === "-") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    if (c === "'" || c === '"') {
      const quote = c;
      out += c;
      i++;
      while (i < n) {
        if (src[i] === "\\") {
          out += src[i] + (src[i + 1] || "");
          i += 2;
          continue;
        }
        if (src[i] === quote) {
          out += quote;
          i++;
          break;
        }
        out += src[i];
        i++;
      }
      continue;
    }
    if (c === "$" && src.substr(i, 2) === "$$") {
      const end = src.indexOf("$$", i + 2);
      if (end === -1) {
        out += src.slice(i);
        break;
      }
      out += src.slice(i, end + 2);
      i = end + 2;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function stringSpans(src) {
  const spans = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === "'" || c === '"') {
      const start = i;
      i++;
      while (i < n) {
        if (src[i] === "\\") {
          i += 2;
          continue;
        }
        if (src[i] === c) {
          i++;
          break;
        }
        i++;
      }
      spans.push([start, i]);
      continue;
    }
    if (c === "$" && src.substr(i, 2) === "$$") {
      const start = i;
      const end = src.indexOf("$$", i + 2);
      if (end === -1) break;
      i = end + 2;
      spans.push([start, i]);
      continue;
    }
    i++;
  }
  return spans;
}

function isInsideString(src, index) {
  for (const [s, e] of stringSpans(src)) {
    if (index >= s && index < e) return true;
  }
  return false;
}

function matchesAlterAt(src, index) {
  const re = new RegExp(ALTER_RE.source, "y");
  re.lastIndex = index;
  return re.test(src);
}

function findUnparsedAlters(src) {
  const unparsed = [];
  const re = /ALTER\s+TABLE\b/gi;
  let m;
  while ((m = re.exec(src)) !== null) {
    if (isInsideString(src, m.index)) continue;
    // Only statements that attempt the column-type form (ALTER COLUMN ... TYPE|SET DATA TYPE)
    // are "unparsed" candidates; ADD COLUMN etc. are different statements.
    const rest = src.slice(m.index, m.index + 200);
    if (!/ALTER\s+COLUMN|SET\s+DATA\s+TYPE/.test(rest)) continue;
    if (!matchesAlterAt(src, m.index)) {
      unparsed.push({ index: m.index, raw: src.slice(m.index, m.index + 80) });
    }
  }
  return unparsed;
}

function parseAlterItems(src) {
  const items = [];
  let m;
  const re = new RegExp(ALTER_RE.source, ALTER_RE.flags);
  while ((m = re.exec(src)) !== null) {
    items.push({ table: m[2], column: m[3], raw: m[0], index: m.index });
  }
  return { items, unparsed: findUnparsedAlters(src) };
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

// A rollback is only valid if it contains actual DDL for the table.column
// (literal ALTER ... TYPE / SET DATA TYPE, or a dynamic format() that binds
// the real table/column values).
function rollbackHasActualDdl(rollbackSrc, table, column) {
  const src = stripComments(rollbackSrc);
  const t = table.toLowerCase();
  const c = column.toLowerCase();
  // Literal DDL: ALTER TABLE [schema.]table ALTER COLUMN column TYPE|SET DATA TYPE
  const literalRe = new RegExp(
    `ALTER\\s+TABLE\\s+(?:ONLY\\s+)?(?:[\\w]+\\s*\\.)?${t}\\b[\\s\\S]{0,300}?ALTER\\s+COLUMN\\s+${c}\\s+(?:TYPE|SET\\s+DATA\\s+TYPE)`,
    "i"
  );
  if (literalRe.test(src)) return true;
  // Dynamic DDL: ALTER TABLE %I ALTER COLUMN %I TYPE (or SET DATA TYPE)
  const dynRe = /ALTER\s+TABLE\s+%I\s+ALTER\s+COLUMN\s+%I\s+(?:TYPE|SET\s+DATA\s+TYPE)/;
  if (!dynRe.test(src)) return false;
  // The table/column must appear in the source (bound values).
  return new RegExp(`(^|[^\\w])${t}\\b`).test(src) && new RegExp(`(^|[^\\w])${c}\\b`).test(src);
}

function findRollbackSources(sqlFiles, migrationRelPath) {
  // Pairing rules:
  // - explicit <base>_rollback.sql sibling (e.g. migrations/manual/fix_column_types.sql -> migrations/manual/fix_column_types_rollback.sql)
  // - or any *_rollback.sql in the same directory (fallback, excluding the migration file itself)
  // The migration file itself must never be treated as its own rollback.
  const explicit = migrationRelPath.replace(/\.sql$/i, "") + "_rollback.sql";
  for (const f of sqlFiles) {
    if (f.rel === explicit) return [f];
  }
  const dir = migrationRelPath.includes("/") ? migrationRelPath.slice(0, migrationRelPath.lastIndexOf("/")) : "";
  const out = [];
  for (const f of sqlFiles) {
    if (f.rel === migrationRelPath) continue;
    if (!f.rel.endsWith("_rollback.sql")) continue;
    if (dir && !f.rel.startsWith(dir + "/")) continue;
    if (!dir && f.rel.includes("/")) continue;
    out.push(f);
  }
  return out;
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
    // Strip comments first: commented-out SQL must not count as evidence.
    const src = stripComments(file.src);
    const { items: alters, unparsed } = parseAlterItems(src);
    if (alters.length === 0 && unparsed.length === 0) continue;

    // Rule: ALTER COLUMN ... TYPE must not appear outside manual dir
    const inManual = file.rel.replace(/\\/g, "/").startsWith(manualPrefix) || file.rel.replace(/\\/g, "/").includes("/manual/");
    if (!inManual) {
      for (const a of alters) {
        violations.push(`${file.rel}: ALTER COLUMN ... TYPE นอก migrations/manual/ (${a.table}.${a.column})`);
      }
      for (const u of unparsed) {
        violations.push(`${file.rel}: unparsed ALTER ... (${u.raw.trim()})`);
      }
      continue;
    }

    for (const u of unparsed) {
      violations.push(`${file.rel}: unparsed ALTER ... (${u.raw.trim()})`);
    }

    const rollbackFiles = findRollbackSources(sqlFiles, file.rel);
    const rollbackSrcs = rollbackFiles.map((rf) => stripComments(rf.src));
    for (const a of alters) {
      const guardOk = hasGuardFor(src, a.table, a.column);
      const backups = findBackupCreateMatches(src, a.table);
      const backupOk = backups.length > 0;
      const backupName = backupOk ? backups[0].name : null;
      // Position rule: the backup `CREATE TABLE ... AS TABLE <table>` must appear before the ALTER in the same file
      const backupBeforeAlter = backups.some((b) => b.index < a.index);
      // Rollback must both reference backup/table/column AND contain actual DDL for table.column
      const rollbackOk = backupOk && rollbackSrcs.some((rs) => rollbackReferencesBackup(rs, backupName, a.table, a.column) && rollbackHasActualDdl(rs, a.table, a.column));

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
        const hasNameRef = backupOk && rollbackSrcs.some((rs) => rollbackReferencesBackup(rs, backupName, a.table, a.column));
        if (hasNameRef) {
          violations.push(`${file.rel}: ${a.table}.${a.column} rollback has no actual DDL (rollback อ้าง backup/table/column แต่ไม่มี DDL จริง)`);
        } else {
          violations.push(`${file.rel}: ${a.table}.${a.column} มี backup ${backupName} แต่ไม่มี rollback ใน migrations/manual/ ที่อ้าง backup/table/column เดียวกัน`);
        }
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
    const { items, unparsed } = parseAlterItems(stripComments(f.src));
    assert.equal(items.length + unparsed.length, 0, `${rel} ต้องไม่มี ALTER COLUMN ... TYPE นอก migrations/manual/`);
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
EXECUTE format('ALTER TABLE %I ALTER COLUMN %I TYPE %s USING %I::%s', 'expenses', 'expense_date', 'date', 'expense_date', 'date');
`);
  const files = loadSqlFilesFromDir(join(dir, "migrations"), dir);
  const violations = validateMigrationSafety(files, { manualDirPrefix: "migrations/manual/" });
  assert.deepEqual(violations, [], `violations: ${violations.join("\n")}`);
});

test("migration-safety NEGATIVE: B1 backup is commented out must fail", () => {
  const dir = mkdtempSync(join(tmpdir(), "mbs-migsafe-"));
  const manual = join(dir, "migrations", "manual");
  mkdirSync(manual, { recursive: true });
  // Backup is only in a comment -- it must not count as evidence
  writeFileSync(join(manual, "bad_commented_backup.sql"), `
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='expenses' AND column_name='expense_date'
               AND data_type IN ('character varying','text')) THEN
    -- EXECUTE 'CREATE TABLE expenses_bak AS TABLE expenses';
    EXECUTE 'ALTER TABLE expenses ALTER COLUMN expense_date TYPE DATE USING expense_date::date';
  END IF;
END $$;
`);
  // Mock rollback that would satisfy the old (comment-unaware) validator,
  // so the only reason the new validator fails is that the backup is commented out.
  writeFileSync(join(manual, "bad_commented_backup_rollback.sql"), `
SELECT 'expenses_bak expenses expense_date';
`);
  const files = loadSqlFilesFromDir(join(dir, "migrations"), dir);
  const violations = validateMigrationSafety(files, { manualDirPrefix: "migrations/manual/" });
  assert.ok(violations.length > 0, "expected validator to fail");
  assert.ok(violations.some((v) => v.includes("expenses.expense_date") && v.includes("backup")), `violations: ${violations.join("\n")}`);
});

test("migration-safety NEGATIVE: B2 schema-qualified ALTER (public.expenses) must fail (no backup)", () => {
  const dir = mkdtempSync(join(tmpdir(), "mbs-migsafe-"));
  const manual = join(dir, "migrations", "manual");
  mkdirSync(manual, { recursive: true });
  // ALTER with schema qualification must be parsed (table = expenses) so missing backup is caught
  writeFileSync(join(manual, "bad_schema_qualified.sql"), `
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='expenses' AND column_name='expense_date'
               AND data_type IN ('character varying','text')) THEN
    EXECUTE 'ALTER TABLE public.expenses ALTER COLUMN expense_date TYPE DATE USING expense_date::date';
  END IF;
END $$;
`);
  const files = loadSqlFilesFromDir(join(dir, "migrations"), dir);
  const violations = validateMigrationSafety(files, { manualDirPrefix: "migrations/manual/" });
  assert.ok(violations.length > 0, "expected validator to fail");
  assert.ok(violations.some((v) => v.includes("expenses.expense_date") && v.includes("backup")), `violations: ${violations.join("\n")}`);
});

test("migration-safety NEGATIVE: B3 SET DATA TYPE must be parsed (missing backup)", () => {
  const dir = mkdtempSync(join(tmpdir(), "mbs-migsafe-"));
  const manual = join(dir, "migrations", "manual");
  mkdirSync(manual, { recursive: true });
  // ALTER ... SET DATA TYPE ... must count as an ALTER item
  writeFileSync(join(manual, "bad_set_data_type.sql"), `
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='expenses' AND column_name='expense_date'
               AND data_type IN ('character varying','text')) THEN
    EXECUTE 'ALTER TABLE expenses ALTER COLUMN expense_date SET DATA TYPE DATE';
  END IF;
END $$;
`);
  const files = loadSqlFilesFromDir(join(dir, "migrations"), dir);
  const violations = validateMigrationSafety(files, { manualDirPrefix: "migrations/manual/" });
  assert.ok(violations.length > 0, "expected validator to fail");
  assert.ok(violations.some((v) => v.includes("expenses.expense_date") && v.includes("backup")), `violations: ${violations.join("\n")}`);
});

test("migration-safety NEGATIVE: B4 rollback is a mock (no actual DDL) must fail", () => {
  const dir = mkdtempSync(join(tmpdir(), "mbs-migsafe-"));
  const manual = join(dir, "migrations", "manual");
  mkdirSync(manual, { recursive: true });
  // Real backup + real ALTER, but rollback only mentions names (no DDL)
  writeFileSync(join(manual, "bad_mock_rollback.sql"), `
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='expenses' AND column_name='expense_date'
               AND data_type IN ('character varying','text')) THEN
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I AS TABLE %I', 'expenses_bak_mock', 'expenses');
    EXECUTE 'ALTER TABLE expenses ALTER COLUMN expense_date TYPE DATE USING expense_date::date';
  END IF;
END $$;
`);
  writeFileSync(join(manual, "bad_mock_rollback_rollback.sql"), `
SELECT 'expenses_bak_mock expenses expense_date';
`);
  const files = loadSqlFilesFromDir(join(dir, "migrations"), dir);
  const violations = validateMigrationSafety(files, { manualDirPrefix: "migrations/manual/" });
  assert.ok(violations.length > 0, "expected validator to fail");
  assert.ok(
    violations.some((v) => v.includes("expenses.expense_date") && v.includes("rollback has no actual DDL")),
    `violations: ${violations.join("\n")}`,
  );
});
