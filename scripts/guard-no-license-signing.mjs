#!/usr/bin/env node
// Guard: Core ห้ามเซ็น license — license authority = Micro-Business-Admin (MBA) เท่านั้น
// (LICENSE_STANDARD.md N1, มีผลตั้งแต่ 2026-11-25, บังคับใช้จริง 2026-12-10)
//
// สแกนทั้ง repo (ยกเว้น node_modules/ .next/ .git/) — exit 1 ถ้าพบ:
//   1) ฟังก์ชันสร้าง license key (ชื่อ createLicense*Key) นอก allowlist
//   2) crypto.createHmac ในไฟล์ที่มี license context นอก allowlist
//      (lib/license.ts เป็น verify-only — hmac ในนั้นใช้ตรวจ signature ไม่ใช่ออก key)
//   3) signing primitives (createPrivateKey( / crypto.sign( / .sign() ในไฟล์ที่มี
//      license context นอก allowlist — CORE-002 S5: จับพฤติกรรม ไม่ใช่แค่ชื่อไฟล์
//      (v2 = Ed25519 verify-only; private key ต้องอยู่ MBA เท่านั้น)
//
// Usage: node scripts/guard-no-license-signing.mjs [rootDir]
//   ไม่ระบุ rootDir = สแกน repo นี้; ระบุ = สแกน directory นั้น (ใช้ทดสอบ fixture)
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const EXTS = new Set([".ts", ".tsx", ".mjs", ".js", ".cjs", ".mts", ".cts", ".jsx"]);
// ข้ามเฉพาะ build/deps — โฟลเดอร์ที่ขึ้นต้นด้วย "." อื่น ๆ ต้องถูกสแกนด้วย
// (CORE-003: ปิด bypass ที่ซ่อน signer ไว้ใน hidden dir)
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "dist", "coverage", ".vercel", ".turbo", ".cache"]);
const LICENSE_CONTEXT = /license|MBS2?\./i;

// path -> เหตุผลที่อนุญาต (ต้องเป็นไฟล์เจาะจง ห้ามยกเว้นทั้งโฟลเดอร์)
const SIGNING_ALLOWLIST = new Map([
  ["scripts/guard-no-license-signing.mjs", "ตัว guard เอง — มี pattern string เท่านั้น ไม่ได้เซ็น"],
  ["tests/admin-license-bridge.test.mjs", "assertion-only: doesNotMatch ตรวจว่า route ไม่มีตัวเซ็น"],
  ["tests/license-authority.test.mjs", "runtime test: มี pattern/fixture string เพื่อพิสูจน์ว่าเซ็นไม่ได้"],
]);
const HMAC_ALLOWLIST = new Map([
  ["lib/license.ts", "verify-only: hmac ใช้ตรวจ signature ของ key ที่ MBA ออก (verifyLicenseKey) ไม่ใช่ออก key"],
]);
const SIGN_PRIMITIVE_ALLOWLIST = new Map([
  ["tests/license-authority.test.mjs", "test fixture: generateKeyPair+sign Ed25519 ใน memory เพื่อพิสูจน์ว่า Core verify ได้ แต่ไม่มี private key จริง"],
  ["lib/auth.ts", "false positive: .sign( เป็น jose JWT session token ไม่ใช่ license key (match เพราะมี type ชื่อ LicenseCheckResult)"],
]);

// สร้าง pattern แบบ dynamic เพื่อไม่ให้ guard ตัวเองโดน grep/scan ตัวเอง
const SIGNING_FN = /createLicense\w*Key/;
const CREATE_HMAC = /createHmac/;
// CORE-003: จับ "พฤติกรรมเซ็น" ให้กว้างขึ้น — เดิมพลาด unqualified sign(), alias และ whitespace
// ทุก pattern ใช้ร่วมกับ LICENSE_CONTEXT เท่านั้น (ไฟล์ทั่วไปไม่ถูกตีความ)
const SIGN_PRIMITIVES = [
  { label: "createPrivateKey", re: /\bcreatePrivateKey\s*\(/ },
  { label: "crypto.sign", re: /\bcrypto\s*\.\s*sign\s*\(/ },
  { label: "sign() (unqualified/alias)", re: /(?<![.\w$])sign\s*\(/ },
  { label: "import { sign } from node:crypto", re: /\{[^}]*\bsign\b[^}]*\}\s*from\s*["']node:crypto["']/ },
  { label: "dynamic import { sign } node:crypto", re: /\{[^}]*\bsign\b[^}]*\}\s*=\s*(?:await\s+)?import\s*\(\s*["']node:crypto["']\s*\)/ },
];

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (SKIP_DIRS.has(entry)) continue;
      yield* walk(full);
    } else if (EXTS.has(entry.slice(entry.lastIndexOf(".")))) {
      yield full;
    }
  }
}

const ROOT = resolve(process.argv[2] || fileURLToPath(new URL("..", import.meta.url)));

const violations = [];
let files = 0;
for (const file of walk(ROOT)) {
  files++;
  const rel = relative(ROOT, file);
  const src = readFileSync(file, "utf8");

  if (SIGNING_FN.test(src) && !SIGNING_ALLOWLIST.has(rel)) {
    violations.push(`${rel}: พบฟังก์ชันสร้าง license key — Core ห้ามเซ็น license (authority = MBA)`);
  }
  if (
    CREATE_HMAC.test(src) &&
    LICENSE_CONTEXT.test(src) &&
    !HMAC_ALLOWLIST.has(rel) &&
    !SIGNING_ALLOWLIST.has(rel)
  ) {
    violations.push(`${rel}: พบ createHmac ที่ผูกกับ license — อาจเป็นการเซ็น key (อนุญาตเฉพาะไฟล์ใน HMAC_ALLOWLIST)`);
  }
  if (
    LICENSE_CONTEXT.test(src) &&
    !SIGN_PRIMITIVE_ALLOWLIST.has(rel) &&
    !SIGNING_ALLOWLIST.has(rel)
  ) {
    for (const { label, re } of SIGN_PRIMITIVES) {
      if (re.test(src)) {
        violations.push(
          `${rel}: พบ signing primitive [${label}] ที่ผูกกับ license — Core ห้ามเซ็น (private key อยู่ MBA เท่านั้น)`
        );
      }
    }
  }
}

if (violations.length > 0) {
  console.error(`check:license-authority FAILED — สแกน ${files} ไฟล์ พบการเซ็น license ใน Core:`);
  for (const v of violations) console.error(`  - ${v}`);
  console.error("แก้โดยย้ายการออก/ต่อ license ไป Micro-Business-Admin (MBA) — ดู docs/LICENSE_STANDARD.md N1");
  process.exit(1);
}

console.log(`check:license-authority OK — สแกน ${files} ไฟล์ ไม่พบการเซ็น license (ยกเว้น allowlist ที่ระบุเหตุผล)`);
