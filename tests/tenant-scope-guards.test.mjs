// Tenant-scope source guards สำหรับ BACKLOG P1/P3/P4 (อัปเดต 2026-12-16)
// ตรวจว่าโค้ดที่แก้เรื่อง company scoping แล้วไม่หลุดกลับไปแบบไม่มี company filter
// (integration-security.test.mjs ครอบพฤติกรรม HTTP จริงใน disposable DB — ไฟล์นี้เป็นชั้น static ที่รันใน npm test ปกติ)
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");

function sqlStrings(text) {
  const out = [];
  for (const m of text.matchAll(/`([^`]*)`/gs)) out.push(m[1]);
  for (const m of text.matchAll(/"([^"\n]*FROM[^"\n]*)"/g)) out.push(m[1]);
  return out;
}

function segment(text, startMarker, endMarker) {
  const start = text.indexOf(startMarker);
  assert.ok(start >= 0, `missing segment start: ${startMarker}`);
  const end = endMarker ? text.indexOf(endMarker, start + startMarker.length) : -1;
  return text.slice(start, end > start ? end : undefined);
}

test("P1: dashboard queries in app/page.tsx are company-scoped", () => {
  const src = read("app/page.tsx");
  const body = segment(src, "async function getDashboardData", "export default");
  const queries = sqlStrings(body).filter((s) =>
    /FROM\s+(expenses|journal_entries|invoices|users|contacts)\b/i.test(s),
  );
  assert.ok(queries.length >= 8, `expected >=8 dashboard tenant queries, got ${queries.length}`);
  for (const q of queries) {
    assert.match(q, /company_id\s*=/, `dashboard query missing company scope: ${q.slice(0, 120)}`);
  }
});

test("P1: getDashboardAlerts queries are company-scoped", () => {
  const src = read("app/actions/settings.ts");
  const body = segment(src, "export async function getDashboardAlerts", "export async function").slice(0, 2000);
  const queries = sqlStrings(body).filter((s) => /FROM\s+(reminders|invoices)\b/i.test(s));
  assert.ok(queries.length >= 2, `expected reminders+invoices alert queries, got ${queries.length}`);
  for (const q of queries) {
    assert.match(q, /company_id\s*=/, `alert query missing company scope: ${q.slice(0, 120)}`);
  }
});

test("P3: invoice/expense detail pages filter by company_id", () => {
  const pages = [
    ["app/invoices/page.tsx", /\bi\.company_id\s*=\s*\$\d/],
    ["app/invoices/edit/[id]/page.tsx", /\bi\.company_id\s*=\s*\$\d/],
    ["app/invoices/preview/[id]/page.tsx", /\bi\.company_id\s*=\s*\$\d/],
    ["app/invoices/wht50/[id]/page.tsx", /\bi\.company_id\s*=\s*\$\d/],
    ["app/expenses/[id]/wht53/page.tsx", /\be\.company_id\s*=\s*\$\d/],
  ];
  for (const [rel, pattern] of pages) {
    assert.match(read(rel), pattern, `${rel} must scope by company_id`);
  }
});

test("P3/P4: createPayment verifies invoice ownership before marking paid", () => {
  const src = read("app/actions/vouchers.ts");
  const body = segment(src, "export async function createPayment(data", "export async function markInvoiceAsPaid");
  const ownAt = body.indexOf("SELECT company_id FROM invoices WHERE id = $1");
  const updateAt = body.indexOf("UPDATE invoices SET status = 'paid'");
  assert.ok(ownAt >= 0, "createPayment must own-check the invoice (SELECT company_id ...)");
  assert.ok(updateAt > ownAt, "own-check must run before UPDATE invoices ... status='paid'");
  assert.match(body, /UPDATE invoices SET status = 'paid' WHERE id = \$1 AND company_id = \$2/);
});

test("P3: getInvoiceItems requires session + own-company invoice (both copies)", () => {
  for (const rel of ["app/actions/vouchers.ts", "app/actions/invoices.ts"]) {
    const body = segment(read(rel), "export async function getInvoiceItems", null).slice(0, 1500);
    assert.match(body, /getUserCompanyId\(session\.user\.id\)/, `${rel}: getInvoiceItems must resolve session company`);
    assert.match(body, /SELECT company_id FROM invoices WHERE id = \$1/, `${rel}: getInvoiceItems must own-check invoice`);
  }
});

test("P4: GET /api/vouchers is session + company scoped", () => {
  const src = read("app/api/vouchers/route.ts");
  assert.match(src, /getUserCompanyId\(session\.user\.id\)/);
  assert.match(src, /FROM payment_vouchers\s+WHERE company_id = \$1/);
});
