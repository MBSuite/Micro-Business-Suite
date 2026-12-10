import test from "node:test";
import assert from "node:assert/strict";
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
