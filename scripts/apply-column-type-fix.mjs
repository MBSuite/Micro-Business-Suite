#!/usr/bin/env node
/**
 * Apply the manual column-type fix migrations (migrations/manual/).
 *
 * ตัวรันเดียวที่แตะไฟล์นี้ได้ — ทุกไฟล์ใน migrations/manual/ ที่แก้ชนิดคอลัมน์
 * ต้องผ่าน script นี้
 *
 * เงื่อนไข (gate ตัวรัน):
 *   1. ต้อง set env `MBS_ALLOW_COLUMN_TYPE_CHANGE=1`
 *   2. ต้องพิมพ์ชื่อ DB ให้ยืนยัน (เทียบกับชื่อ DB ที่เชื่อมต่อจริง)
 *   3. รัน `scripts/check-column-types.mjs` ก่อนและหลัง
 *
 * ไม่รันอัตโนมัติโดย bootstrap — ใช้ script นี้รันเฉพาะหลังอนุมัติ
 * (ดู docs/RUNBOOK_COLUMN_TYPE_CHANGE.md)
 */

import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";
import { spawnSync } from "node:child_process";
import { Client } from "pg";
import { assertSafeWriteTarget, formatTargetLabel } from "./_lib/db-target-guard.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CHECK_SCRIPT = join(ROOT, "scripts", "check-column-types.mjs");
// ไฟล์ใน migrations/manual/ ที่แก้ชนิดคอลัมน์ (rollback อยู่นอกเพื่อไม่รัน)
const APPLY_FILES = [
  join("migrations", "manual", "fix_column_types.sql"),
  join("migrations", "manual", "fix_column_types_date_timestamp.sql"),
];

if (process.env.MBS_ALLOW_COLUMN_TYPE_CHANGE !== "1") {
  console.error("MBS_ALLOW_COLUMN_TYPE_CHANGE must be set to 1 to run this script.");
  console.error("This script changes existing column types; it is gated by design.");
  process.exit(1);
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set (expected in .env.local or environment).");
  process.exit(1);
}

// Safety: refuse to touch a production DB unless explicitly allowed.
const target = assertSafeWriteTarget({
  confirm: process.env.CONFIRM_DB,
  databaseUrl: process.env.DATABASE_URL,
});
console.log(formatTargetLabel(target));

async function promptConfirm(dbName) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(
      `พิมพ์ชื่อ DB ให้ยืนยัน (ได้รับ: ${dbName}): `
    );
    return answer.trim();
  } finally {
    rl.close();
  }
}

function runCheckColumnTypes() {
  const res = spawnSync(process.execPath, [CHECK_SCRIPT], { encoding: "utf8" });
  const output = `${res.stdout || ""}${res.stderr || ""}`.trim();
  return { status: res.status, output };
}

const client = new Client({ connectionString });
await client.connect();

const { rows: dbRows } = await client.query("SELECT current_database() AS db");
const dbName = dbRows[0]?.db;
if (!dbName) {
  console.error("Could not determine database name.");
  await client.end();
  process.exit(1);
}

const answer = await promptConfirm(dbName);
if (answer !== dbName) {
  console.error(`DB name mismatch: expected "${dbName}", got "${answer}". Aborting.`);
  await client.end();
  process.exit(1);
}

// 1) check-column-types ก่อน (exit 2 = ไม่สามารถเชื่อมต่อ)
const before = runCheckColumnTypes();
if (before.status === 2) {
  console.error("check-column-types could not connect to the database (exit 2). Aborting.");
  await client.end();
  process.exit(1);
}
console.log("--- check-column-types (before) ---");
console.log(before.output);
console.log(`before exit code: ${before.status}`);

for (const f of APPLY_FILES) {
  if (!existsSync(join(ROOT, f))) {
    console.error(`Missing migration file: ${f}`);
    await client.end();
    process.exit(1);
  }
}

// 2) รันไฟล์ manual ที่แก้ชนิดคอลัมน์ (ทั้งคู่ เป็นไปตามที่ถูกออก)
for (const f of APPLY_FILES) {
  const sql = readFileSync(join(ROOT, f), "utf8");
  try {
    await client.query(sql);
    console.log(`OK   ${f}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`FAIL ${f}\n     ${msg.split("\n")[0]}`);
    await client.end();
    process.exit(1);
  }
}

// 3) check-column-types หลัง (ต้อง exit 0 = ทุกคอลัมน์ตรงแล้ว)
const after = runCheckColumnTypes();
if (after.status !== 0) {
  console.error("--- check-column-types (after) ---");
  console.log(after.output);
  console.error(`after check-column-types failed: exit ${after.status} (expected 0).`);
  console.error("The manual column-type fix did not produce the expected types.");
  await client.end();
  process.exit(1);
}
console.log("--- check-column-types (after) ---");
console.log(after.output);
console.log(`after exit code: ${after.status}`);

console.log("\nManual column-type fix applied (env gate MBS_ALLOW_COLUMN_TYPE_CHANGE=1 + DB name confirmed).");
await client.end();
process.exit(0);
