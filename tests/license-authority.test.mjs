import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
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

test("guard (CORE-003) จับ unqualified sign / whitespace / alias / MBS2 context / hidden dir", () => {
  const fixtures = {
    "unqualified-sign.mjs":
      `import { sign } from "node:crypto";\n` +
      `export function issueLicense(privateKey, payload) {\n` +
      `  return \`MBS2.\${payload}.\${sign(null, Buffer.from(payload), privateKey).toString("base64url")}\`;\n` +
      `}\n`,
    "whitespace-sign.ts":
      `// license key issuer\n` +
      `export function issue(payload: string, key: any) {\n` +
      `  return crypto . sign (null, Buffer.from(payload), key);\n` +
      `}\n`,
    "alias-import.mjs":
      `import { sign as makeSig } from "node:crypto";\n` +
      `// license\n` +
      `export function issueLicense(payload, key) { return makeSig(null, Buffer.from(payload), key); }\n`,
    "mbs2-context.mjs":
      `// MBS2. license keys are built here\n` +
      `import crypto from "node:crypto";\n` +
      `export function build(payload, key) { return \`MBS2.\${payload}.\${crypto.sign(null, Buffer.from(payload), key).toString("base64url")}\`; }\n`,
  };
  const dir = mkdtempSync(join(tmpdir(), "license-guard-bypass-"));
  try {
    for (const [name, body] of Object.entries(fixtures)) {
      const sub = mkdtempSync(join(dir, "case-"));
      writeFileSync(join(sub, name), body);
      const result = runGuard(sub);
      assert.equal(result.code, 1, `${name} ต้องถูกจับ\n${result.out}`);
    }
    const hidden = mkdtempSync(join(dir, "case-"));
    mkdirSync(join(hidden, ".hidden"));
    writeFileSync(
      join(hidden, ".hidden", "evil.mjs"),
      `import { sign } from "node:crypto";\n` +
        `export function issueLicense(p, k) { return \`MBS2.\${p}.\${sign(null, Buffer.from(p), k).toString("base64url")}\`; }\n`
    );
    const hiddenResult = runGuard(hidden);
    assert.equal(hiddenResult.code, 1, `hidden dir ต้องถูกสแกน\n${hiddenResult.out}`);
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

test("v2 Ed25519: issued_at ในอนาคต (นาฬิกาถูกย้อน) ถูกปฏิเสธ", () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const publicKeyB64 = publicKey.export({ format: "der", type: "spki" }).toString("base64");
  const future = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const key = signV2(makePayload({ issued_at: future }), privateKey);
  const out = runV2Cases(
    [{ name: "issued_at future rejected", key, fn: "v2", expectValid: false, expectReason: "clock_rollback_suspected" }],
    publicKeyB64
  );
  process.stdout.write(out);
  assert.match(out, /PASS issued_at future rejected/);
});

test("v2 Ed25519: ไม่มี LICENSE_PUBLIC_KEY → fail closed", () => {  const { privateKey } = crypto.generateKeyPairSync("ed25519");
  const key = signV2(makePayload(), privateKey);
  const out = runV2Cases([{ name: "no public key configured", key, fn: "v2", expectValid: false }], "");
  process.stdout.write(out);
  assert.match(out, /PASS no public key configured/);
});

test("validateLicensePayload rejects non-finite / non-integer limits (1e999)", () => {
  const dir = mkdtempSync(join(tmpdir(), "license-validate-"));
  try {
    const script = join(dir, "check.ts");
    writeFileSync(
      script,
      `import { validateLicensePayload } from ${JSON.stringify(LICENSE_TS_URL)};\n` +
        `const base = ${JSON.stringify(makePayload())};\n` +
        `const cases = [\n` +
        `  { name: "1e999 max_users", payload: { ...base, max_users: 1e999 }, expectOk: false },\n` +
        `  { name: "Infinity max_users", payload: { ...base, max_users: Infinity }, expectOk: false },\n` +
        `  { name: "NaN max_users", payload: { ...base, max_users: NaN }, expectOk: false },\n` +
        `  { name: "float max_users", payload: { ...base, max_users: 1.5 }, expectOk: false },\n` +
        `  { name: "1e999 max_transactions_per_month", payload: { ...base, max_transactions_per_month: 1e999 }, expectOk: false },\n` +
        `  { name: "valid integer limits", payload: { ...base, max_users: 1, max_transactions_per_month: 1 }, expectOk: true },\n` +
        `];\n` +
        `let failed = 0;\n` +
        `for (const c of cases) {\n` +
        `  const r = validateLicensePayload(c.payload as any);\n` +
        `  const ok = r.ok === c.expectOk;\n` +
        `  console.log((ok ? "PASS" : "FAIL") + " " + c.name + " ok=" + r.ok);\n` +
        `  if (!ok) failed++;\n` +
        `}\n` +
        `process.exit(failed ? 1 : 0);\n`
    );
    const out = execFileSync(TSX, [script], { encoding: "utf8", env: { ...process.env } });
    process.stdout.write(out);
    assert.match(out, /PASS 1e999 max_users/);
    assert.doesNotMatch(out, /FAIL/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verifyConfiguredLicense/verifyLicenseKeyAuto do not throw when LICENSE_SALT missing", () => {
  const dir = mkdtempSync(join(tmpdir(), "license-nosalt-"));
  try {
    const script = join(dir, "check.ts");
    const fakeV1 = "MBS.eyJwcm9kdWN0IjoibWljcm8tYnVzaW5lc3Mtc3VpdGUifQ.sig";
    writeFileSync(
      script,
      `import { verifyLicenseKeyAuto, verifyConfiguredLicense } from ${JSON.stringify(LICENSE_TS_URL)};\n` +
        `const fakeV1 = ${JSON.stringify(fakeV1)};\n` +
        `const cases: Array<{name:string; ok:boolean; err?:string}> = [];\n` +
        `try {\n` +
        `  const r1 = verifyLicenseKeyAuto(fakeV1);\n` +
        `  cases.push({ name: "verifyLicenseKeyAuto v1 without SALT", ok: r1.valid === false && typeof r1.reason === "string" && r1.reason === "license_salt_missing" });\n` +
        `} catch (e) {\n` +
        `  cases.push({ name: "verifyLicenseKeyAuto v1 without SALT", ok: false, err: String(e) });\n` +
        `}\n` +
        `try {\n` +
        `  process.env.MBS_LICENSE_KEY = fakeV1;\n` +
        `  const r2 = verifyConfiguredLicense();\n` +
        `  cases.push({ name: "verifyConfiguredLicense v1 without SALT", ok: r2.valid === false && typeof r2.reason === "string" && r2.reason === "license_salt_missing" });\n` +
        `} catch (e) {\n` +
        `  cases.push({ name: "verifyConfiguredLicense v1 without SALT", ok: false, err: String(e) });\n` +
        `}\n` +
        `// CORE-003: non-string input ต้องไม่ throw (fail closed)\n` +
        `for (const [label, bad] of [["null", null], ["undefined", undefined], ["number", 123], ["object", {}]] as const) {\n` +
        `  try {\n` +
        `    const r = verifyLicenseKeyAuto(bad as any);\n` +
        `    cases.push({ name: "verifyLicenseKeyAuto non-string " + label, ok: r.valid === false && r.reason === "unsupported_key_version" });\n` +
        `  } catch (e) {\n` +
        `    cases.push({ name: "verifyLicenseKeyAuto non-string " + label, ok: false, err: String(e) });\n` +
        `  }\n` +
        `}\n` +
        `let failed = 0;\n` +
        `for (const c of cases) {\n` +
        `  console.log((c.ok ? "PASS" : "FAIL") + " " + c.name + (c.err ? " err=" + c.err : ""));\n` +
        `  if (!c.ok) failed++;\n` +
        `}\n` +
        `process.exit(failed ? 1 : 0);\n`
    );
    const env = { ...process.env };
    delete env.LICENSE_SALT;
    delete env.MBS_LICENSE_KEY;
    const out = execFileSync(TSX, [script], { encoding: "utf8", env });
    process.stdout.write(out);
    assert.match(out, /PASS verifyLicenseKeyAuto v1 without SALT/);
    assert.match(out, /PASS verifyConfiguredLicense v1 without SALT/);
    assert.match(out, /PASS verifyLicenseKeyAuto non-string null/);
    assert.match(out, /PASS verifyLicenseKeyAuto non-string object/);
    assert.doesNotMatch(out, /FAIL/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
