import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MIGRATIONS_DIR = join(ROOT, "migrations");

// ALTER COLUMN <col> TYPE — คำสั่งที่เปลี่ยนชนิดคอลัมน์
const ALTER_COLUMN_TYPE_RE = /ALTER\s+COLUMN\s+\w+\s+TYPE/;
// Guard ชนิดคอลัมน์ (IF EXISTS ... information_schema.columns ...)
const IF_EXISTS_RE = /IF\s+EXISTS/;
// Backup table (CREATE TABLE ... AS TABLE)
const CREATE_TABLE_RE = /CREATE\s+TABLE/;

function listSqlFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...listSqlFiles(full));
    } else if (entry.endsWith(".sql")) {
      out.push(full);
    }
  }
  return out;
}

function listSqlFilesRelativeToRoot() {
  return listSqlFiles(MIGRATIONS_DIR).map((f) => relative(ROOT, f));
}

test("migration-safety: every ALTER COLUMN ... TYPE has the IF EXISTS guard and the CREATE TABLE backup in the same file", () => {
  const violations = [];
  for (const rel of listSqlFilesRelativeToRoot()) {
    const lines = readFileSync(join(ROOT, rel), "utf8").split("\n");
    let hasGuard = false;
    let hasBackup = false;
    for (const line of lines) {
      if (ALTER_COLUMN_TYPE_RE.test(line)) {
        if (!hasGuard) {
          violations.push(`${rel}: ALTER COLUMN ... TYPE โดยไม่มี IF EXISTS guard ในไฟล์เดียวกัน`);
        }
        if (!hasBackup) {
          violations.push(`${rel}: ALTER COLUMN ... TYPE โดยไม่มี CREATE TABLE backup ในไฟล์เดียวกัน`);
        }
      }
      if (IF_EXISTS_RE.test(line)) hasGuard = true;
      if (CREATE_TABLE_RE.test(line)) hasBackup = true;
    }
  }
  assert.deepEqual(violations, [], `migration files with unsafe ALTER COLUMN ... TYPE:\n${violations.join("\n")}`);
});

test("migration-safety: ไม่มี migration นอก migrations/manual/ ที่แก้ชนิดคอลัมน์", () => {
  for (const rel of listSqlFilesRelativeToRoot()) {
    if (!rel.startsWith(join("migrations", "manual") + "/")) {
      const src = readFileSync(join(ROOT, rel), "utf8");
      assert.doesNotMatch(src, ALTER_COLUMN_TYPE_RE, `${rel} ต้องไม่มี ALTER COLUMN ... TYPE`);
    }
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
