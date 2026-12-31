import { test, before, after } from "node:test";
import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { Client } from "pg";

const baseUrl = process.env.MBS_TEST_BASE_URL;
const databaseUrl = process.env.MBS_TEST_DATABASE_URL;
const jwtSecret = process.env.MBS_TEST_JWT_SECRET;
const productionUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL;
const enabled = Boolean(baseUrl && databaseUrl && jwtSecret);

let client;
let defaultUserIds = {};

function skipUnlessConfigured(t) {
  if (!enabled) {
    t.skip("Set MBS_TEST_BASE_URL, MBS_TEST_DATABASE_URL, and MBS_TEST_JWT_SECRET to run integration security tests");
    return false;
  }
  return true;
}

function assertNotProductionDatabase() {
  assert.ok(databaseUrl, "MBS_TEST_DATABASE_URL is required");
  assert.ok(productionUrl, "DATABASE_URL or POSTGRES_URL must be configured for the production-safety comparison");
  assert.notEqual(databaseUrl, productionUrl, "MBS_TEST_DATABASE_URL must not equal DATABASE_URL or POSTGRES_URL");
}

async function tokenFor(role, id = String(defaultUserIds[role] || "1")) {
  const { SignJWT } = await import("jose");
  return new SignJWT({
    id,
    email: `${role}@security-test.invalid`,
    name: `Security ${role}`,
    role,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(jwtSecret));
}

async function request(path, options = {}) {
  const headers = new Headers(options.headers);
  if (options.token) headers.set("Cookie", `session-token=${options.token}`);
  return fetch(new URL(path, baseUrl), {
    ...options,
    headers,
    redirect: "manual",
  });
}

async function expectStatus(path, status, options = {}) {
  const response = await request(path, options);
  assert.equal(response.status, status, `${options.method || "GET"} ${path} should return ${status}, got ${response.status}`);
  return response;
}

before(async () => {
  if (!enabled) return;
  assertNotProductionDatabase();
  client = new Client({ connectionString: databaseUrl });
  await client.connect();
  const fixture = `security-session-${Date.now()}`;
  const company = await client.query(
    "INSERT INTO companies (name) VALUES ($1) RETURNING id",
    [fixture],
  );
  for (const role of ["user", "admin", "superadmin"]) {
    const user = await client.query(
      `INSERT INTO users (name, email, password, role, status, company_id)
       VALUES ($1, $2, $3, $4, 'active', $5)
       RETURNING id`,
      [`Security ${role}`, `${fixture}-${role}@security-test.invalid`, "not-a-password", role, company.rows[0].id],
    );
    defaultUserIds[role] = user.rows[0].id;
  }
  defaultUserIds.companyId = company.rows[0].id;
});

after(async () => {
  if (client && defaultUserIds.companyId) {
    await client.query(
      "DELETE FROM users WHERE company_id = $1",
      [defaultUserIds.companyId],
    );
    await client.query("DELETE FROM companies WHERE id = $1", [defaultUserIds.companyId]);
  }
  await client?.end();
});

test("test database is isolated from production configuration", async (t) => {
  if (!skipUnlessConfigured(t)) return;
  assertNotProductionDatabase();
  const result = await client.query("SELECT current_database() AS database_name");
  assert.ok(result.rows[0]?.database_name, "test database connection should be usable");
});

test("protected routes reject requests without a token", async (t) => {
  if (!skipUnlessConfigured(t)) return;
  const protectedRoutes = [
    ["/api/payments", "GET"],
    ["/api/payments/1", "GET"],
    ["/api/company", "GET"],
    ["/api/settings", "GET"],
    ["/api/google-drive/connect", "GET"],
    ["/api/google-drive/disconnect", "POST"],
    ["/api/import", "POST"],
    ["/api/admin/backup", "GET"],
    ["/api/users/1", "DELETE"],
    ["/api/db_schema", "GET"],
  ];

  for (const [path, method] of protectedRoutes) {
    await expectStatus(path, 401, {
      method,
      body: method === "POST" ? "{}" : undefined,
      headers: method === "POST" ? { "Content-Type": "application/json" } : undefined,
    });
  }
});

test("Bridge metadata requires a session or service Bearer token", async (t) => {
  if (!skipUnlessConfigured(t)) return;

  await expectStatus("/api/bridge/sync", 401);

  const serviceResponse = await request("/api/bridge/sync", {
    headers: { Authorization: "Bearer integration-bridge-token" },
  });
  assert.equal(serviceResponse.status, 200);
  const serviceBody = await serviceResponse.json();
  assert.deepEqual(serviceBody.allowed_events.sort(), [
    "hotel.booking.checked_out",
    "order.paid",
    "payment.received",
    "pharmacy.sale.paid",
    "rent.receipt",
    "service.contract.paid",
  ]);

  const sessionResponse = await request("/api/bridge/sync", {
    token: await tokenFor("user"),
  });
  assert.equal(sessionResponse.status, 200);
});

test("bridge link claim rejects burst attempts with 429", async (t) => {
  if (!skipUnlessConfigured(t)) return;
  const ip = `203.0.113.${String(Date.now()).slice(-2).padStart(2, "0")}`;
  const body = JSON.stringify({
    code: "AAAAAAAA",
    module: "retail",
    shop_code: "RTCCAAX",
    shop_name: "Local Claim Rate Limit Test",
  });
  const attempts = [];
  for (let i = 0; i < 51; i += 1) {
    attempts.push(
      request("/api/bridge/link/claim", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer integration-bridge-token",
          "X-Forwarded-For": ip,
        },
        body,
      }),
    );
  }
  const responses = await Promise.all(attempts);
  const statuses = responses.map((response) => response.status);
  assert.equal(statuses.filter((status) => status === 400).length, 50);
  assert.equal(statuses.filter((status) => status === 429).length, 1);
  const limited = responses.find((response) => response.status === 429);
  assert.ok(limited);
  assert.ok(limited.headers.get("retry-after"));
  const limitedBody = await limited.json();
  assert.equal(limitedBody.error_code, "RATE_LIMITED");
});

test("registration page offers Rental and Hotel business types", async (t) => {
  if (!skipUnlessConfigured(t)) return;

  const response = await request("/register");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /value="rental"/);
  assert.match(html, /value="hotel"/);
});

test("regular users cannot access admin actions", async (t) => {
  if (!skipUnlessConfigured(t)) return;
  const token = await tokenFor("user");

  await expectStatus("/api/admin/backup?format=json", 403, { token });
  await expectStatus("/api/google-drive/connect", 403, { token });
  await expectStatus("/api/google-drive/disconnect", 403, { method: "POST", token });
  await expectStatus("/api/reset_billing", 403, {
    method: "POST",
    token,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ confirmToken: "RESET_BILLING_CONFIRMED" }),
  });
});

test("superadmin can reach non-destructive admin backup on test database", async (t) => {
  if (!skipUnlessConfigured(t)) return;
  const token = await tokenFor("superadmin");
  const response = await request("/api/admin/backup?format=json", { token });
  assert.equal(response.status, 200, `superadmin backup should return 200, got ${response.status}`);
  assert.match(response.headers.get("content-type") || "", /application\/json/);
});

test("webhook idempotency key is scoped by company", async (t) => {
  if (!skipUnlessConfigured(t)) return;
  const fixture = `ic${String(Date.now()).slice(-8)}`;
  const companies = await client.query(
    "INSERT INTO companies (name) VALUES ($1), ($2) RETURNING id",
    [`${fixture}_a`, `${fixture}_b`],
  );
  const [companyA, companyB] = companies.rows;
  const users = await client.query(
    `INSERT INTO users (name, email, password, role, status, company_id)
     VALUES ($1, $2, $3, 'user', 'active', $4),
            ($5, $6, $7, 'user', 'active', $8)
     RETURNING id, company_id`,
    [
      "Cross Company A", `${fixture}_a@security-test.invalid`, "not-a-password", companyA.id,
      "Cross Company B", `${fixture}_b@security-test.invalid`, "not-a-password", companyB.id,
    ],
  );
  const userA = users.rows.find((row) => row.company_id === companyA.id);
  const userB = users.rows.find((row) => row.company_id === companyB.id);

  await client.query(
    `INSERT INTO company_settings (company_id, name, invoice_prefix)
     VALUES ($1, $2, $3), ($4, $5, $6)`,
    [companyA.id, `${fixture}_a`, `${fixture}_A-`, companyB.id, `${fixture}_b`, `${fixture}_B-`],
  );

  const eventId = `shared-event-${fixture}`;
  const payload = {
    provider: "cross-company-test",
    event: "order",
    event_id: eventId,
    order: { items: [{ description: "Cross tenant item", qty: 1, price: 10 }] },
  };

  try {
    const tokenA = await tokenFor("user", String(userA.id));
    const tokenB = await tokenFor("user", String(userB.id));
    const sendA = () => request("/api/integrations/webhook", {
      method: "POST",
      token: tokenA,
      headers: { "Content-Type": "application/json", "Idempotency-Key": eventId },
      body: JSON.stringify(payload),
    });

    const firstA = await sendA();
    assert.equal(firstA.status, 200);
    const firstABody = await firstA.json();
    assert.equal(firstABody.success, true);
    assert.equal(firstABody.duplicate, undefined);

    const replayA = await sendA();
    assert.equal(replayA.status, 200);
    const replayABody = await replayA.json();
    assert.equal(replayABody.duplicate, true);

    const firstB = await request("/api/integrations/webhook", {
      method: "POST",
      token: tokenB,
      headers: { "Content-Type": "application/json", "Idempotency-Key": eventId },
      body: JSON.stringify(payload),
    });
    assert.equal(firstB.status, 200);
    const firstBBody = await firstB.json();
    assert.equal(firstBBody.success, true);
    assert.equal(firstBBody.duplicate, undefined);

    const replayB = await request("/api/integrations/webhook", {
      method: "POST",
      token: tokenB,
      headers: { "Content-Type": "application/json", "Idempotency-Key": eventId },
      body: JSON.stringify(payload),
    });
    assert.equal(replayB.status, 200);
    const replayBBody = await replayB.json();
    assert.equal(replayBBody.duplicate, true);

    const eventRows = await client.query(
      `SELECT company_id, provider, event_id
       FROM integration_webhook_events
       WHERE provider = 'cross-company-test' AND event_id = $1
       ORDER BY company_id`,
      [eventId],
    );
    assert.equal(eventRows.rowCount, 2);
    assert.deepEqual(
      eventRows.rows.map((row) => row.company_id).sort((a, b) => a - b),
      [companyA.id, companyB.id].sort((a, b) => a - b),
    );

    const invoiceRows = await client.query(
      `SELECT company_id, count(*)::int AS count
       FROM invoices
       WHERE invoice_number LIKE $1 OR invoice_number LIKE $2
       GROUP BY company_id
       ORDER BY company_id`,
      [`${fixture}_A-%`, `${fixture}_B-%`],
    );
    assert.equal(invoiceRows.rowCount, 2);
    assert.deepEqual(
      invoiceRows.rows.map((row) => Number(row.count)),
      [1, 1],
    );
  } finally {
    await client.query("DELETE FROM invoice_items WHERE invoice_id IN (SELECT id FROM invoices WHERE invoice_number LIKE $1 OR invoice_number LIKE $2)", [`${fixture}_A-%`, `${fixture}_B-%`]);
    await client.query("DELETE FROM invoices WHERE invoice_number LIKE $1 OR invoice_number LIKE $2", [`${fixture}_A-%`, `${fixture}_B-%`]);
    await client.query("DELETE FROM integration_webhook_events WHERE provider = 'cross-company-test' AND event_id = $1", [eventId]);
    await client.query("DELETE FROM company_settings WHERE company_id = ANY($1::int[])", [[companyA.id, companyB.id]]);
    await client.query("DELETE FROM users WHERE company_id = ANY($1::int[])", [[companyA.id, companyB.id]]);
    await client.query("DELETE FROM companies WHERE id = ANY($1::int[])", [[companyA.id, companyB.id]]);
  }
});

test("legacy webhook requires an idempotency key and creates an invoice only once", async (t) => {
  if (!skipUnlessConfigured(t)) return;
  const companyId = defaultUserIds.companyId;
  const prefix = `WH${Date.now()}-`;
  await client.query(
    `INSERT INTO company_settings (company_id, name, invoice_prefix)
     VALUES ($1, 'Webhook test', $2)
     ON CONFLICT (company_id) WHERE company_id IS NOT NULL
     DO UPDATE SET invoice_prefix = EXCLUDED.invoice_prefix`,
    [companyId, prefix],
  );
  const token = await tokenFor("user");
  const payload = {
    provider: "integration-test",
    event: "order",
    order: { items: [{ description: "Test item", qty: 2, price: 10 }] },
  };
  const missingKeyResponse = await request("/api/integrations/webhook", {
    method: "POST",
    token,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  assert.equal(missingKeyResponse.status, 400);

  const key = `webhook-test-${Date.now()}`;
  const send = () => request("/api/integrations/webhook", {
    method: "POST",
    token,
    headers: { "Content-Type": "application/json", "Idempotency-Key": key },
    body: JSON.stringify(payload),
  });
  const responses = await Promise.all([send(), send()]);
  assert.deepEqual(responses.map((response) => response.status), [200, 200]);
  const results = await Promise.all(responses.map((response) => response.json()));
  assert.equal(results[0].invoiceId, results[1].invoiceId);
  assert.equal(results.filter((result) => result.duplicate === true).length, 1);
  const invoices = await client.query(
    "SELECT id FROM invoices WHERE company_id = $1 AND invoice_number LIKE $2",
    [companyId, `${prefix}%`],
  );
  assert.equal(invoices.rowCount, 1);
});

test("legacy webhook rejects users without a valid company mapping", async (t) => {
  if (!skipUnlessConfigured(t)) return;
  const fixture = `unmapped-user-${Date.now()}`;
  const user = await client.query(
    `INSERT INTO users (name, email, password, role, status, company_id)
     VALUES ($1, $2, 'unused', 'user', 'active', NULL)
     RETURNING id`,
    [fixture, `${fixture}@security-test.invalid`],
  );
  try {
    const response = await request("/api/integrations/webhook", {
      method: "POST",
      token: await tokenFor("user", String(user.rows[0].id)),
      headers: { "Content-Type": "application/json", "Idempotency-Key": fixture },
      body: JSON.stringify({ provider: "integration-test", event: "order" }),
    });
    assert.equal(response.status, 403);
  } finally {
    await client.query("DELETE FROM users WHERE id = $1", [user.rows[0].id]);
  }
});

test("admin can delete a company member and deleted sessions are invalid", async (t) => {
  if (!skipUnlessConfigured(t)) return;
  const fixture = `member_delete_${Date.now()}`;
  // Sync กับ quota gate (G0-3): บริษัทที่ trial_end ว่างและไม่ใช่บริษัทหลักจะถูก assertCompanyQuota บล็อก (403)
  // seed ให้เป็น trial ที่ถูกต้องเหมือนตอนสมัครจริง (register: trial_end = +30 วัน)
  const company = await client.query(
    "INSERT INTO companies (name, trial_end) VALUES ($1, NOW() + INTERVAL '30 days') RETURNING id",
    [fixture],
  );
  const admin = await client.query(
    `INSERT INTO users (name, email, password, role, status, company_id)
     VALUES ($1, $2, $3, 'admin', 'active', $4) RETURNING id`,
    ["Member Delete Admin", `${fixture}-admin@security-test.invalid`, "unused", company.rows[0].id],
  );
  const member = await client.query(
    `INSERT INTO users (name, email, password, role, status, company_id)
     VALUES ($1, $2, $3, 'user', 'active', $4) RETURNING id`,
    ["Member Delete Target", `${fixture}-member@security-test.invalid`, "unused", company.rows[0].id],
  );
  await client.query(
    "INSERT INTO user_groups (user_id, group_id) VALUES ($1, 3)",
    [member.rows[0].id],
  );

  try {
    const token = await tokenFor("admin", String(admin.rows[0].id));
    const response = await request(`/api/users/${member.rows[0].id}`, {
      method: "DELETE",
      token,
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      success: true,
      deletedUserId: member.rows[0].id,
    });

    const deletedUser = await client.query(
      "SELECT id FROM users WHERE id = $1",
      [member.rows[0].id],
    );
    assert.equal(deletedUser.rowCount, 0);
    const deletedGroups = await client.query(
      "SELECT id FROM user_groups WHERE user_id = $1",
      [member.rows[0].id],
    );
    assert.equal(deletedGroups.rowCount, 0);

    const deletedSessionToken = await tokenFor("user", String(member.rows[0].id));
    await expectStatus("/api/bridge/sync", 401, { token: deletedSessionToken });
  } finally {
    await client.query("DELETE FROM users WHERE id = ANY($1::int[])", [
      [admin.rows[0].id, member.rows[0].id],
    ]);
    await client.query("DELETE FROM companies WHERE id = $1", [company.rows[0].id]);
  }
});

test("internal diagnostics: db_schema OK for superadmin; production-only routes stay blocked", async (t) => {
  if (!skipUnlessConfigured(t)) return;
  const token = await tokenFor("superadmin");

  await expectStatus("/api/db_schema", 200, { token });
  await expectStatus("/api/debug/auth", 404, { token });
  await expectStatus("/api/migrate", 404, { method: "POST", token });
  await expectStatus("/system-audit?test=database", 404, { token });
});

test("cross-company payment access is denied", async (t) => {
  if (!skipUnlessConfigured(t)) return;
  const fixture = `security_${Date.now()}`;

  await client.query("BEGIN");
  try {
    const tenantColumns = await client.query(
      `SELECT table_name, column_name
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name IN ('invoices', 'payments')
         AND column_name = 'company_id'`,
    );
    assert.equal(
      tenantColumns.rows.length,
      2,
      "payments and invoices must expose company_id before cross-company authorization can be verified",
    );

    const companies = await client.query(
      "INSERT INTO companies (name) VALUES ($1), ($2) RETURNING id",
      [`${fixture}_a`, `${fixture}_b`],
    );
    const [companyA, companyB] = companies.rows;
    const users = await client.query(
      "INSERT INTO users (name, email, password, role, status, company_id) VALUES ($1, $2, $3, 'user', 'active', $4) RETURNING id",
      ["Security Test User", `${fixture}@security-test.invalid`, "not-a-password", companyA.id],
    );
    const invoice = await client.query(
      "INSERT INTO invoices (invoice_number, issue_date, net_amount, vat_amount, status, company_id) VALUES ($1, CURRENT_DATE, 1, 0, 'pending', $2) RETURNING id",
      [`${fixture}_invoice`, companyB.id],
    );
    const payment = await client.query(
      "INSERT INTO payments (payment_no, invoice_id, amount, payment_date, payment_method, status, company_id) VALUES ($1, $2, 1, CURRENT_DATE, 'test', 'completed', $3) RETURNING id",
      [`${fixture}_payment`, invoice.rows[0].id, companyB.id],
    );

    await client.query("COMMIT");
    const token = await tokenFor("user", String(users.rows[0].id));
    const response = await request(`/api/payments/${payment.rows[0].id}`, { token });
    assert.ok([403, 404].includes(response.status), `cross-company payment access should return 403/404, got ${response.status}`);
  } finally {
    await client.query("ROLLBACK");
    await client.query("BEGIN");
    await client.query("DELETE FROM payments WHERE payment_no LIKE $1", [`${fixture}_%`]);
    await client.query("DELETE FROM invoices WHERE invoice_number LIKE $1", [`${fixture}_%`]);
    await client.query("DELETE FROM users WHERE email = $1", [`${fixture}@security-test.invalid`]);
    await client.query("DELETE FROM companies WHERE name LIKE $1", [`${fixture}_%`]);
    await client.query("COMMIT");
  }
});

test("non-superadmins cannot assign the superadmin group", async (t) => {
  if (!skipUnlessConfigured(t)) return;
  const fixture = `group_security_${Date.now()}`;
  const company = await client.query(
    "INSERT INTO companies (name) VALUES ($1) RETURNING id",
    [fixture],
  );
  const admin = await client.query(
    "INSERT INTO users (name, email, password, role, status, company_id) VALUES ($1, $2, $3, 'admin', 'active', $4) RETURNING id",
    ["Test Admin", `${fixture}_admin@security-test.invalid`, "not-a-password", company.rows[0].id],
  );
  const target = await client.query(
    "INSERT INTO users (name, email, password, role, status, company_id) VALUES ($1, $2, $3, 'user', 'active', $4) RETURNING id",
    ["Test Target", `${fixture}_target@security-test.invalid`, "not-a-password", company.rows[0].id],
  );
  await client.query(
    "INSERT INTO user_groups (user_id, group_id) VALUES ($1, 1)",
    [admin.rows[0].id],
  );

  try {
    const token = await tokenFor("admin", String(admin.rows[0].id));
    const staleGroupAccess = await request("/api/ai/audit", { token });
    assert.equal(staleGroupAccess.status, 403, "a legacy group 1 membership must not grant superadmin access");

    const response = await request(`/api/users/${target.rows[0].id}/groups`, {
      method: "POST",
      token,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ groupIds: [1] }),
    });
    assert.equal(response.status, 403, "an admin must not assign the superadmin group");
    const membership = await client.query(
      "SELECT 1 FROM user_groups WHERE user_id = $1 AND group_id = 1",
      [target.rows[0].id],
    );
    assert.equal(membership.rowCount, 0, "the denied request must not create a group assignment");
  } finally {
    await client.query("DELETE FROM users WHERE id = ANY($1::int[])", [
      [admin.rows[0].id, target.rows[0].id],
    ]);
    await client.query("DELETE FROM companies WHERE id = $1", [company.rows[0].id]);
  }
});

test("cross-company invoice and contact pages do not disclose records", async (t) => {
  if (!skipUnlessConfigured(t)) return;
  const fixture = `tenant_read_${Date.now()}`;
  const companies = await client.query(
    "INSERT INTO companies (name) VALUES ($1), ($2) RETURNING id",
    [`${fixture}_a`, `${fixture}_b`],
  );
  const user = await client.query(
    "INSERT INTO users (name, email, password, role, status, company_id) VALUES ($1, $2, $3, 'user', 'active', $4) RETURNING id",
    ["Tenant Reader", `${fixture}@security-test.invalid`, "not-a-password", companies.rows[0].id],
  );
  const contact = await client.query(
    "INSERT INTO contacts (name, email, phone, address, tax_id, company_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
    ["Private Tenant Contact", `${fixture}@private.invalid`, "00000000", "Private address", "private-tax-id", companies.rows[1].id],
  );
  const invoice = await client.query(
    "INSERT INTO invoices (invoice_number, issue_date, contact_id, net_amount, company_id) VALUES ($1, CURRENT_DATE, $2, 1, $3) RETURNING id",
    [`${fixture}_invoice`, contact.rows[0].id, companies.rows[1].id],
  );
  const expense = await client.query(
    "INSERT INTO expenses (expense_number, title, contact_id, amount, expense_date, company_id) VALUES ($1, $2, $3, 1, CURRENT_DATE, $4) RETURNING id",
    [`${fixture}_expense`, "Private expense", contact.rows[0].id, companies.rows[1].id],
  );

  try {
    const token = await tokenFor("user", String(user.rows[0].id));
    const invoiceResponse = await request(`/invoices/preview/${invoice.rows[0].id}`, { token });
    assert.equal(invoiceResponse.status, 404, "cross-company invoice preview should be hidden");
    const editInvoiceResponse = await request(`/invoices/edit/${invoice.rows[0].id}`, { token });
    assert.equal(editInvoiceResponse.status, 404, "cross-company invoice edit should be hidden");
    const whtInvoiceResponse = await request(`/invoices/wht50/${invoice.rows[0].id}`, { token });
    assert.equal(whtInvoiceResponse.status, 404, "cross-company withholding document should be hidden");
    const expenseResponse = await request(`/expenses/${expense.rows[0].id}/wht53`, { token });
    assert.equal(expenseResponse.status, 404, "cross-company expense withholding document should be hidden");

    const contactResponse = await request(`/contacts/edit/${contact.rows[0].id}`, { token });
    const contactBody = await contactResponse.text();
    assert.ok(
      !contactBody.includes(`${fixture}@private.invalid`) &&
        !contactBody.includes("Private address") &&
        !contactBody.includes("private-tax-id"),
      "cross-company contact data must not be rendered",
    );
  } finally {
    await client.query("DELETE FROM invoices WHERE id = $1", [invoice.rows[0].id]);
    await client.query("DELETE FROM expenses WHERE id = $1", [expense.rows[0].id]);
    await client.query("DELETE FROM contacts WHERE id = $1", [contact.rows[0].id]);
    await client.query("DELETE FROM users WHERE id = $1", [user.rows[0].id]);
    await client.query("DELETE FROM companies WHERE id = $1 OR id = $2", [
      companies.rows[0].id,
      companies.rows[1].id,
    ]);
  }
});

test("company API scopes data and omits bank and OAuth credentials", async (t) => {
  if (!skipUnlessConfigured(t)) return;
  const fixture = `company_settings_${Date.now()}`;
  const company = await client.query(
    "INSERT INTO companies (name) VALUES ($1) RETURNING id",
    [fixture],
  );
  const user = await client.query(
    "INSERT INTO users (name, email, password, role, status, company_id) VALUES ($1, $2, $3, 'user', 'active', $4) RETURNING id",
    ["Settings Reader", `${fixture}@security-test.invalid`, "not-a-password", company.rows[0].id],
  );
  await client.query(
    `INSERT INTO company_settings (company_id, name, bank_account_number, google_client_secret, google_refresh_token)
     VALUES ($1, $2, $3, $4, $5)`,
    [company.rows[0].id, fixture, `${fixture}_bank`, `${fixture}_secret`, `${fixture}_refresh`],
  );

  try {
    const token = await tokenFor("user", String(user.rows[0].id));
    const response = await request("/api/company", { token });
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.ok(!body.includes(`${fixture}_bank`));
    assert.ok(!body.includes(`${fixture}_secret`));
    assert.ok(!body.includes(`${fixture}_refresh`));
    const updateResponse = await request("/api/company/update", {
      method: "POST",
      token,
    });
    assert.equal(updateResponse.status, 403, "regular users must not update company settings");
    const settingsApiResponse = await request("/api/settings", {
      method: "PUT",
      token,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: `${fixture}_modified` }),
    });
    assert.equal(settingsApiResponse.status, 403, "regular users must not update settings through the JSON API");
    const settingsPage = await request("/settings", { token });
    const settingsBody = await settingsPage.text();
    assert.ok(!settingsBody.includes(`${fixture}_secret`));
    assert.ok(!settingsBody.includes(`${fixture}_refresh`));
  } finally {
    await client.query("DELETE FROM users WHERE id = $1", [user.rows[0].id]);
    await client.query("DELETE FROM companies WHERE id = $1", [company.rows[0].id]);
  }
});
function base32DecodeForTotp(input) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let value = 0;
  const output = [];
  for (const char of input.toUpperCase().replace(/=+$/g, "").replace(/\s+/g, "")) {
    const index = alphabet.indexOf(char);
    if (index < 0) throw new Error("invalid base32");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(output);
}

function totpForTest(secret, timeMs = Date.now()) {
  const counter = BigInt(Math.floor(timeMs / 1000 / 30));
  const counterBuffer = Buffer.alloc(8);
  let remaining = counter;
  for (let i = 7; i >= 0; i--) {
    counterBuffer[i] = Number(remaining & BigInt(255));
    remaining >>= BigInt(8);
  }
  const hmac = createHmac("sha1", base32DecodeForTotp(secret)).update(counterBuffer).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1000000).padStart(6, "0");
}

test("two-factor authentication can be enrolled and used for login", async (t) => {
  if (!skipUnlessConfigured(t)) return;
  const fixture = `twofa_${Date.now()}`;
  const company = await client.query(
    "INSERT INTO companies (name) VALUES ($1) RETURNING id",
    [fixture],
  );
  const user = await client.query(
    `INSERT INTO users (name, email, password, role, status, company_id)
     VALUES ($1, $2, $3, 'user', 'active', $4) RETURNING id`,
    ["2FA Test User", `${fixture}@security-test.invalid`, "$2b$10$/XAEkKyJGBD5WDPMF.ahDe1MdRvZ0YqwRAyQxMCrh2Q2KbKWn2hjS", company.rows[0].id],
  );
  const userId = user.rows[0].id;
  const email = `${fixture}@security-test.invalid`;

  try {
    const loginResponse = await fetch(new URL("/api/login", baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "password123" }),
    });
    assert.equal(loginResponse.status, 200);
    const loginCookie = loginResponse.headers.get("set-cookie")?.split(";")[0];
    assert.ok(loginCookie);

    const setupResponse = await fetch(new URL("/api/auth/2fa/setup", baseUrl), {
      method: "POST",
      headers: { Cookie: loginCookie },
    });
    assert.equal(setupResponse.status, 200);
    const setupBody = await setupResponse.json();
    assert.ok(setupBody.secret);
    assert.ok(setupBody.otpauthUri);

    const enableResponse = await fetch(new URL("/api/auth/2fa/enable", baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: loginCookie },
      body: JSON.stringify({ code: totpForTest(setupBody.secret) }),
    });
    assert.equal(enableResponse.status, 200);
    const enableBody = await enableResponse.json();
    assert.equal(enableBody.recoveryCodes.length, 10);

    const secondLoginResponse = await fetch(new URL("/api/login", baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "password123" }),
    });
    assert.equal(secondLoginResponse.status, 200);
    const secondLoginBody = await secondLoginResponse.json();
    assert.equal(secondLoginBody.requires2FA, true);
    assert.ok(secondLoginBody.pendingToken);

    const verifyResponse = await fetch(new URL("/api/auth/2fa/verify-login", baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pendingToken: secondLoginBody.pendingToken, code: totpForTest(setupBody.secret) }),
    });
    assert.equal(verifyResponse.status, 200);
    assert.ok(verifyResponse.headers.get("set-cookie")?.includes("session-token="));
  } finally {
    await client.query("DELETE FROM user_recovery_codes WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM users WHERE id = $1", [userId]);
    await client.query("DELETE FROM companies WHERE id = $1", [company.rows[0].id]);
  }
});

test("2FA recovery code and TOTP replay/race (concurrent)", async (t) => {
  if (!skipUnlessConfigured(t)) return;
  const fixture = `twofa_race_${Date.now()}`;
  const company = await client.query(
    "INSERT INTO companies (name) VALUES ($1) RETURNING id",
    [fixture],
  );
  const password = "password123";
  const passwordHash = "$2b$10$/XAEkKyJGBD5WDPMF.ahDe1MdRvZ0YqwRAyQxMCrh2Q2KbKWn2hjS";
  const user = await client.query(
    `INSERT INTO users (name, email, password, role, status, company_id)
     VALUES ($1, $2, $3, 'user', 'active', $4) RETURNING id`,
    ["2FA Race User", `${fixture}@security-test.invalid`, passwordHash, company.rows[0].id],
  );
  const userId = user.rows[0].id;
  const email = `${fixture}@security-test.invalid`;

  try {
    // enroll + enable 2FA
    const loginResponse = await fetch(new URL("/api/login", baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.10" },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(loginResponse.status, 200);
    const loginCookie = loginResponse.headers.get("set-cookie")?.split(";")[0];
    assert.ok(loginCookie);

    const setupResponse = await fetch(new URL("/api/auth/2fa/setup", baseUrl), {
      method: "POST",
      headers: { Cookie: loginCookie, "X-Forwarded-For": "203.0.113.10" },
    });
    assert.equal(setupResponse.status, 200);
    const setupBody = await setupResponse.json();

    const enableResponse = await fetch(new URL("/api/auth/2fa/enable", baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: loginCookie, "X-Forwarded-For": "203.0.113.10" },
      body: JSON.stringify({ code: totpForTest(setupBody.secret) }),
    });
    assert.equal(enableResponse.status, 200);
    const enableBody = await enableResponse.json();
    assert.equal(enableBody.recoveryCodes.length, 10);
    const recoveryCode = enableBody.recoveryCodes[0];

    // login -> pendingToken
    const secondLogin = await fetch(new URL("/api/login", baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.11" },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(secondLogin.status, 200);
    const secondLoginBody = await secondLogin.json();
    assert.equal(secondLoginBody.requires2FA, true);
    assert.ok(secondLoginBody.pendingToken);

    // 15 concurrent recovery-code verifications with the SAME code
    const attempts = await Promise.all(
      Array.from({ length: 15 }, () =>
        fetch(new URL("/api/auth/2fa/verify-login", baseUrl), {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.20" },
          body: JSON.stringify({ pendingToken: secondLoginBody.pendingToken, recoveryCode }),
        }).then(async (r) => ({ status: r.status, body: await r.text() }))
      )
    );
    const statusCounts = attempts.reduce((acc, a) => { acc[a.status] = (acc[a.status] || 0) + 1; return acc; }, {});
    console.log("[2fa-race] recovery concurrent statusCounts=", statusCounts);

    const success = attempts.filter((a) => a.status === 200);
    const rejected = attempts.filter((a) => [401, 403, 409].includes(a.status));
    assert.equal(success.length, 1, `expected exactly 1 success, got ${JSON.stringify(statusCounts)}`);
    assert.equal(rejected.length, 14, `expected 14 rejected (401/403/409), got ${JSON.stringify(statusCounts)}`);

    // DB: recovery code used exactly once
    const usedRows = await client.query(
      "SELECT id, used_at FROM user_recovery_codes WHERE user_id = $1 AND used_at IS NOT NULL",
      [userId],
    );
    assert.equal(usedRows.rows.length, 1, `expected exactly 1 used recovery code row, got ${usedRows.rows.length}`);
    console.log("[2fa-race] used_recovery_rows=", usedRows.rows.length, "used_at=", usedRows.rows[0].used_at);

    // replay same recovery code after race
    const replayLogin = await fetch(new URL("/api/login", baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.12" },
      body: JSON.stringify({ email, password }),
    });
    const replayLoginBody = await replayLogin.json();
    const replay = await fetch(new URL("/api/auth/2fa/verify-login", baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.21" },
      body: JSON.stringify({ pendingToken: replayLoginBody.pendingToken, recoveryCode }),
    });
    console.log("[2fa-race] replay_same_recovery_status=", replay.status);
    assert.notEqual(replay.status, 200, "replayed recovery code must not succeed");

    // TOTP race: same code 15 concurrent requests (separate case)
    const totpLogin = await fetch(new URL("/api/login", baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.13" },
      body: JSON.stringify({ email, password }),
    });
    const totpLoginBody = await totpLogin.json();
    assert.equal(totpLoginBody.requires2FA, true);
    const totpCode = totpForTest(setupBody.secret);
    const totpAttempts = await Promise.all(
      Array.from({ length: 15 }, () =>
        fetch(new URL("/api/auth/2fa/verify-login", baseUrl), {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.30" },
          body: JSON.stringify({ pendingToken: totpLoginBody.pendingToken, code: totpCode }),
        }).then(async (r) => ({ status: r.status }))
      )
    );
    const totpStatusCounts = totpAttempts.reduce((acc, a) => { acc[a.status] = (acc[a.status] || 0) + 1; return acc; }, {});
    console.log("[2fa-race] totp concurrent statusCounts=", totpStatusCounts);
    const totpSuccess = totpAttempts.filter((a) => a.status === 200);
    const totpRejected = totpAttempts.filter((a) => [401, 403, 409].includes(a.status));
    assert.equal(totpSuccess.length, 1, `expected exactly 1 TOTP success, got ${JSON.stringify(totpStatusCounts)}`);
    assert.equal(totpRejected.length, 14, `expected 14 rejected TOTP attempts, got ${JSON.stringify(totpStatusCounts)}`);

    // replay same TOTP code after race must fail
    const totpReplayLogin = await fetch(new URL("/api/login", baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.14" },
      body: JSON.stringify({ email, password }),
    });
    const totpReplayLoginBody = await totpReplayLogin.json();
    const totpReplay = await fetch(new URL("/api/auth/2fa/verify-login", baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.31" },
      body: JSON.stringify({ pendingToken: totpReplayLoginBody.pendingToken, code: totpCode }),
    });
    console.log("[2fa-race] replay_same_totp_status=", totpReplay.status);
    assert.notEqual(totpReplay.status, 200, "replayed TOTP code must not succeed");
  } finally {
    await client.query("DELETE FROM user_recovery_codes WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM users WHERE id = $1", [userId]);
    await client.query("DELETE FROM companies WHERE id = $1", [company.rows[0].id]);
  }
});

// BACKLOG P4 (2026-12-16): GET /api/vouchers ต้องคืนเฉพาะของบริษัท session เท่านั้น
test("cross-company vouchers API returns only own-company vouchers", async (t) => {
  if (!skipUnlessConfigured(t)) return;
  const fixture = `vouchers_${Date.now()}`;
  const companies = await client.query(
    "INSERT INTO companies (name) VALUES ($1), ($2) RETURNING id",
    [`${fixture}_a`, `${fixture}_b`],
  );
  const user = await client.query(
    "INSERT INTO users (name, email, password, role, status, company_id) VALUES ($1, $2, $3, 'user', 'active', $4) RETURNING id",
    ["Voucher Reader", `${fixture}@security-test.invalid`, "not-a-password", companies.rows[0].id],
  );
  const voucherA = await client.query(
    "INSERT INTO payment_vouchers (voucher_no, issue_date, amount, status, company_id) VALUES ($1, CURRENT_DATE, 10, 'issued', $2) RETURNING id",
    [`${fixture}_VA`, companies.rows[0].id],
  );
  const voucherB = await client.query(
    "INSERT INTO payment_vouchers (voucher_no, issue_date, amount, status, company_id) VALUES ($1, CURRENT_DATE, 20, 'issued', $2) RETURNING id",
    [`${fixture}_VB`, companies.rows[1].id],
  );

  try {
    const token = await tokenFor("user", String(user.rows[0].id));
    const response = await request("/api/vouchers", { token });
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.ok(body.includes(`${fixture}_VA`), "own-company voucher should be listed");
    assert.ok(!body.includes(`${fixture}_VB`), "cross-company voucher must not be listed");

    const anonymous = await request("/api/vouchers");
    assert.equal(anonymous.status, 401, "vouchers API without session should be 401");
  } finally {
    await client.query("DELETE FROM payment_vouchers WHERE id = $1 OR id = $2", [
      voucherA.rows[0].id,
      voucherB.rows[0].id,
    ]);
    await client.query("DELETE FROM users WHERE id = $1", [user.rows[0].id]);
    await client.query("DELETE FROM companies WHERE id = $1 OR id = $2", [
      companies.rows[0].id,
      companies.rows[1].id,
    ]);
  }
});

// BACKLOG P1 (2026-12-16): dashboard ของบริษัท A ต้องไม่แสดงยอด/รายการของบริษัท B
test("dashboard does not disclose another company's records", async (t) => {
  if (!skipUnlessConfigured(t)) return;
  const fixture = `dash_${Date.now()}`;
  const companies = await client.query(
    "INSERT INTO companies (name) VALUES ($1), ($2) RETURNING id",
    [`${fixture}_a`, `${fixture}_b`],
  );
  const [companyA, companyB] = companies.rows;
  const user = await client.query(
    "INSERT INTO users (name, email, password, role, status, company_id) VALUES ($1, $2, $3, 'user', 'active', $4) RETURNING id",
    ["Dashboard Reader", `${fixture}@security-test.invalid`, "not-a-password", companyA.id],
  );
  const contactB = await client.query(
    "INSERT INTO contacts (name, email, phone, address, tax_id, company_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
    [`${fixture}_b_contact`, `${fixture}b@private.invalid`, "000", "Private", "b-tax", companyB.id],
  );
  const invoiceB = await client.query(
    "INSERT INTO invoices (invoice_number, issue_date, contact_id, net_amount, vat_amount, status, company_id) VALUES ($1, CURRENT_DATE, $2, 987654321, 0, 'pending', $3) RETURNING id",
    [`${fixture}_BINV`, contactB.rows[0].id, companyB.id],
  );
  const expenseB = await client.query(
    "INSERT INTO expenses (expense_number, title, contact_id, amount, expense_date, company_id) VALUES ($1, $2, $3, 876543219, CURRENT_DATE, $4) RETURNING id",
    [`${fixture}_BEXP`, "Private expense", contactB.rows[0].id, companyB.id],
  );
  const reminderB = await client.query(
    "INSERT INTO reminders (title, due_date, status, company_id) VALUES ($1, CURRENT_DATE + INTERVAL '7 days', 'pending', $2) RETURNING id",
    [`${fixture}_BREM`, companyB.id],
  );
  const invoiceA = await client.query(
    "INSERT INTO invoices (invoice_number, issue_date, net_amount, vat_amount, status, company_id) VALUES ($1, CURRENT_DATE, 1234567, 0, 'pending', $2) RETURNING id",
    [`${fixture}_AINV`, companyA.id],
  );
  const reminderA = await client.query(
    "INSERT INTO reminders (title, due_date, status, company_id) VALUES ($1, CURRENT_DATE + INTERVAL '7 days', 'pending', $2) RETURNING id",
    [`${fixture}_AREM`, companyA.id],
  );

  try {
    const token = await tokenFor("user", String(user.rows[0].id));
    const response = await request("/", { token });
    assert.equal(response.status, 200, `dashboard should render for own-company user, got ${response.status}`);
    const html = await response.text();
    // positive controls: ข้อมูลของ A ต้องแสดง (ไม่งั้นเทสต์ว่างเปล่า)
    assert.ok(html.includes(`${fixture}_AREM`), "own-company reminder should be rendered on dashboard");
    assert.ok(
      html.includes("1,234,567") || html.includes("1234567"),
      "own-company pending total should be rendered on dashboard",
    );
    // ข้อมูลของ B ต้องไม่รั่ว
    assert.ok(!html.includes(`${fixture}_BINV`), "cross-company invoice number must not be rendered");
    assert.ok(!html.includes(`${fixture}_BREM`), "cross-company reminder must not be rendered");
    assert.ok(
      !html.includes("987,654,321") && !html.includes("987654321"),
      "cross-company invoice total must not leak into dashboard stats",
    );
    assert.ok(
      !html.includes("876,543,219") && !html.includes("876543219"),
      "cross-company expense total must not leak into dashboard stats",
    );
  } finally {
    await client.query("DELETE FROM invoices WHERE id = $1 OR id = $2", [
      invoiceA.rows[0].id,
      invoiceB.rows[0].id,
    ]);
    await client.query("DELETE FROM expenses WHERE id = $1", [expenseB.rows[0].id]);
    await client.query("DELETE FROM reminders WHERE id = $1 OR id = $2", [
      reminderA.rows[0].id,
      reminderB.rows[0].id,
    ]);
    await client.query("DELETE FROM contacts WHERE id = $1", [contactB.rows[0].id]);
    await client.query("DELETE FROM users WHERE id = $1", [user.rows[0].id]);
    await client.query("DELETE FROM companies WHERE id = $1 OR id = $2", [companyA.id, companyB.id]);
  }
});
