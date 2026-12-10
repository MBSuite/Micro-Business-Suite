#!/usr/bin/env node
// Guard: Core ห้ามเซ็น license — license authority = Micro-Business-Admin (MBA) เท่านั้น
// (LICENSE_STANDARD.md N1, มีผลตั้งแต่ 2026-11-25)
// exit 1 ถ้าพบ:
//   1) ฟังก์ชันสร้าง license key (ชื่อขึ้นต้น createLicense) ใน app/ lib/ scripts/
//   2) crypto.createHmac ที่ผูกกับ license payload นอก lib/license.ts
//      (lib/license.ts เป็น verify-only — hmac ในนั้นใช้ตรวจ signature ไม่ใช่ออก key)
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SCAN_DIRS = ["app", "lib", "scripts"];
const EXTS = new Set([".ts", ".tsx", ".mjs", ".js"]);
const VERIFY_ONLY_FILES = new Set(["lib/license.ts"]);
const SELF = "scripts/guard-no-license-signing.mjs";
const LICENSE_CONTEXT = /license|MBS\./i;
// สร้าง pattern แบบ dynamic เพื่อไม่ให้ guard ตัวเองโดน grep acceptance
const SIGNING_FN = new RegExp(["createLicense", "Key", "\\("].join(""));
const SIGNING_FN_NAME = /createLicense\w*Key/;

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "node_modules" || entry.startsWith(".")) continue;
      yield* walk(full);
    } else if (EXTS.has(entry.slice(entry.lastIndexOf(".")))) {
      yield full;
    }
  }
}

const violations = [];
for (const dir of SCAN_DIRS) {
  const abs = join(ROOT, dir);
  let entries;
  try {
    entries = [...walk(abs)];
  } catch {
    continue;
  }
  for (const file of entries) {
    const rel = relative(ROOT, file);
    if (rel === SELF) continue;
    const src = readFileSync(file, "utf8");
    if (SIGNING_FN.test(src) || SIGNING_FN_NAME.test(src)) {
      violations.push(`${rel}: พบฟังก์ชันสร้าง license key — Core ห้ามเซ็น license (authority = MBA)`);
    }
    if (
      /createHmac/.test(src) &&
      LICENSE_CONTEXT.test(src) &&
      !VERIFY_ONLY_FILES.has(rel)
    ) {
      violations.push(`${rel}: พบ createHmac ที่ผูกกับ license นอก lib/license.ts — อาจเป็นการเซ็น key`);
    }
  }
}

if (violations.length > 0) {
  console.error("check:license-authority FAILED — พบการเซ็น license ใน Core:");
  for (const v of violations) console.error(`  - ${v}`);
  console.error("แก้โดยย้ายการออก/ต่อ license ไป Micro-Business-Admin (MBA) — ดู docs/LICENSE_STANDARD.md N1");
  process.exit(1);
}

console.log("check:license-authority OK — ไม่พบการเซ็น license ใน Core (app/ lib/ scripts/)");
