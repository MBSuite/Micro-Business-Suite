import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const GUARD = join(ROOT, "scripts/guard-no-license-signing.mjs");
const EXTS = new Set([".ts", ".tsx", ".mjs", ".js", ".cjs", ".mts", ".cts", ".jsx"]);
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "dist", "coverage"]);

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (SKIP_DIRS.has(entry) || entry.startsWith(".")) continue;
      yield* walk(full);
    } else if (EXTS.has(entry.slice(entry.lastIndexOf(".")))) {
      yield full;
    }
  }
}

function runGuard(root) {
  try {
    const out = execFileSync("node", [GUARD, root], { encoding: "utf8" });
    return { code: 0, out };
  } catch (error) {
    return { code: error.status ?? 1, out: `${error.stdout || ""}${error.stderr || ""}` };
  }
}

test("archived license CLIs throw — เซ็น key ไม่ได้จริง", async () => {
  const issue = await import(pathToFileURL(join(ROOT, "_archives/license-cli/issue-license.mjs")).href);
  const quick = await import(pathToFileURL(join(ROOT, "_archives/license-cli/issue-license-quick.mjs")).href);
  assert.throws(() => issue.issueLicense(), /Micro-Business-Admin/);
  assert.throws(() => quick.issueLicenseQuick(), /Micro-Business-Admin/);
});

test("ไม่มีโค้ดใน repo ที่ประกอบ signed license key (MBS.<payload>.<sig>)", () => {
  const assembly = /`[^`]*MBS\.\$\{|["'`]MBS\.["'`]\s*\+|MBS\.\$\{/;
  const hits = [];
  for (const file of walk(ROOT)) {
    const src = readFileSync(file, "utf8");
    if (assembly.test(src)) hits.push(file);
  }
  assert.deepEqual(hits, [], `พบการประกอบ key: ${hits.join(", ")}`);
});

test("guard ผ่านกับ tree ปัจจุบัน (exit 0)", () => {
  const result = runGuard(ROOT);
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, /OK/);
});

test("guard exit 1 กับ fixture ปลอมที่มี createHmac ผูก license", () => {
  const dir = mkdtempSync(join(tmpdir(), "license-guard-"));
  try {
    writeFileSync(
      join(dir, "evil-signer.mjs"),
      `import crypto from "node:crypto";\n` +
        `export function sign(payload) {\n` +
        `  const sig = crypto.createHmac("sha256", "salt").update(payload).digest("base64url");\n` +
        `  return \`MBS.\${payload}.\${sig}\`;\n` +
        `}\n`
    );
    const result = runGuard(dir);
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /FAILED/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ============================================================
// CORE-002 เฟส 2a — v2 license (MBS2.<payload>.<sig>) Ed25519 verify
// private key มีเฉพาะใน memory ของ test นี้ — ไม่ commit, ไม่เขียน log
// lib/license.ts เป็น TypeScript → รัน assertion ผ่าน tsx child process
// ============================================================

const TSX = join(ROOT, "node_modules", ".bin", "tsx");
const LICENSE_TS_URL = pathToFileURL(join(ROOT, "lib", "license.ts")).href;

function b64urlJson(obj) {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
}

function makePayload(overrides = {}) {
  return {
    product: "micro-business-suite",
    mode: "perpetual",
    license_type: "STANDARD",
    licensee: "Fixture Licensee",
    company: "Fixture Co",
    issued_at: new Date().toISOString(),
    max_users: 5,
    max_transactions_per_month: 1000,
    allowed_features: [],
    ...overrides,
  };
}

// เซ็น v2 key ด้วย private key ชั่วคราว — เหมือนสิ่งที่ MBA จะทำ (แต่ใน memory)
function signV2(payload, privateKey) {
  const payloadB64 = b64urlJson(payload);
  const sigB64 = crypto.sign(null, Buffer.from(payloadB64, "base64url"), privateKey).toString("base64url");
  return `MBS2.${payloadB64}.${sigB64}`;
}

function runV2Cases(cases, publicKeyB64) {
  const dir = mkdtempSync(join(tmpdir(), "license-v2-"));
  try {
    const script = join(dir, "check.ts");
    writeFileSync(
      script,
      `import { verifyLicenseKeyV2, verifyLicenseKeyAuto } from ${JSON.stringify(LICENSE_TS_URL)};\n` +
        `const cases = JSON.parse(process.env.V2_CASES);\n` +
        `let failed = 0;\n` +
        `for (const c of cases) {\n` +
        `  const r = c.fn === "auto" ? verifyLicenseKeyAuto(c.key) : verifyLicenseKeyV2(c.key);\n` +
        `  const ok = r.valid === c.expectValid && (c.expectReason === undefined || r.reason === c.expectReason);\n` +
        `  console.log((ok ? "PASS" : "FAIL") + " " + c.name + " valid=" + r.valid + " reason=" + (r.reason ?? "-") + " error=" + (r.error ?? "-"));\n` +
        `  if (!ok) failed++;\n` +
        `}\n` +
        `process.exit(failed ? 1 : 0);\n`
    );
    const out = execFileSync(TSX, [script], {
      encoding: "utf8",
      env: { ...process.env, LICENSE_PUBLIC_KEY: publicKeyB64, V2_CASES: JSON.stringify(cases) },
    });
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("v2 Ed25519: valid key ผ่าน / tampered / wrong key / malformed ปฏิเสธ", () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const publicKeyB64 = publicKey.export({ format: "der", type: "spki" }).toString("base64");

  const goodKey = signV2(makePayload(), privateKey);
  const payloadB64 = goodKey.split(".")[1];
  const tamperedPayload = payloadB64.slice(0, -1) + (payloadB64.endsWith("A") ? "B" : "A");
  const tamperedKey = `MBS2.${tamperedPayload}.${goodKey.split(".")[2]}`;

  const other = crypto.generateKeyPairSync("ed25519");
  const wrongKey = signV2(makePayload(), other.privateKey);

  const cases = [
    { name: "valid v2 key", key: goodKey, fn: "v2", expectValid: true },
    { name: "tampered payload → signature_mismatch", key: tamperedKey, fn: "v2", expectValid: false, expectReason: "signature_mismatch" },
    { name: "signed by other private key → signature_mismatch", key: wrongKey, fn: "v2", expectValid: false, expectReason: "signature_mismatch" },
    { name: "malformed v2 → invalid format", key: "MBS2.abc", fn: "v2", expectValid: false },
    { name: "auto dispatch: v2 key valid", key: goodKey, fn: "auto", expectValid: true },
    { name: "auto dispatch: unknown prefix → unsupported_key_version", key: "XXX.aaa.bbb", fn: "auto", expectValid: false, expectReason: "unsupported_key_version" },
  ];

  const out = runV2Cases(cases, publicKeyB64);
  process.stdout.write(out);
  assert.match(out, /PASS valid v2 key/);
  assert.doesNotMatch(out, /FAIL/);
});

test("v2 Ed25519: หลาย public key คั่นด้วย , (rotation) ยัง verify ได้", () => {
  const k1 = crypto.generateKeyPairSync("ed25519");
  const k2 = crypto.generateKeyPairSync("ed25519");
  const pub1 = k1.publicKey.export({ format: "der", type: "spki" }).toString("base64");
  const pub2 = k2.publicKey.export({ format: "der", type: "spki" }).toString("base64");
  const key = signV2(makePayload(), k2.privateKey);

  const out = runV2Cases([{ name: "second key in rotation list", key, fn: "v2", expectValid: true }], `${pub1},${pub2}`);
  process.stdout.write(out);
  assert.match(out, /PASS second key in rotation list/);
});

test("v2 Ed25519: ไม่มี LICENSE_PUBLIC_KEY → fail closed", () => {
  const { privateKey } = crypto.generateKeyPairSync("ed25519");
  const key = signV2(makePayload(), privateKey);
  const out = runV2Cases([{ name: "no public key configured", key, fn: "v2", expectValid: false }], "");
  process.stdout.write(out);
  assert.match(out, /PASS no public key configured/);
});
