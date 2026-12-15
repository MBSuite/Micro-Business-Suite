import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const route = readFileSync(join(ROOT, "app/api/bridge/admin-license/route.ts"), "utf8");
const envExample = readFileSync(join(ROOT, ".env.example"), "utf8");
const proxy = readFileSync(join(ROOT, "proxy.ts"), "utf8");

test("Admin license bridge ใช้ token เฉพาะงาน (ไม่ใช้ MBS_BRIDGE_TOKEN ซ้ำ)", () => {
  assert.match(route, /MBS_ADMIN_LICENSE_TOKEN/);
  assert.doesNotMatch(route, /process\.env\.MBS_BRIDGE_TOKEN/);
  assert.match(route, /hasBridgeServiceToken\(request, configuredToken\)/);
  assert.match(envExample, /^MBS_ADMIN_LICENSE_TOKEN=/m);
});

test("proxy อนุญาต bridge path ผ่านไปให้ route handler ตรวจ token เอง", () => {
  assert.match(proxy, /"\/api\/bridge\/admin-license"/);
});

test("proxy อนุญาต managed INTL endpoints ให้ gateway proof guards ตรวจเอง", () => {
  for (const endpoint of [
    "/api/intl-sync/push",
    "/api/intl-sync/poll-queue",
    "/api/intl-sync/token/rotate",
    "/api/intl-sync/token/confirm",
    "/api/intl-sync/token/revoke",
  ]) {
    assert.ok(proxy.includes(`"${endpoint}"`), `proxy must pass ${endpoint} through`);
  }
});

test("Admin license bridge ปฏิเสธเมื่อยังไม่ตั้ง token (fail closed)", () => {
  assert.match(route, /if \(!configuredToken\)/);
  assert.match(route, /503/);
  assert.match(route, /Unauthorized/);
});

test("Core ไม่มีสิทธิ์เซ็น license — VERIFY เท่านั้น ISSUE/RENEW/REVOKE ตอบ 410", () => {
  assert.match(route, /from "@\/lib\/license"/);
  assert.match(route, /verifyLicenseKeyAuto\(/);
  assert.match(route, /MBS2\./);
  assert.doesNotMatch(route, /createHmac|timingSafeEqual/);
  assert.doesNotMatch(route, /createLicenseKey\(/);
  assert.match(route, /LICENSE_AUTHORITY_MBA/);
  assert.match(route, /status:\s*410/);
  for (const action of ["ISSUE", "RENEW", "REVOKE"]) {
    assert.ok(route.includes(`"${action}"`), `ต้องยังรู้จัก action ${action} เพื่อปฏิเสธ`);
  }
});
