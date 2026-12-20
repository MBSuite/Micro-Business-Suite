import test from "node:test";
import assert from "node:assert/strict";
import {
  ALLOWED_EVENTS,
  validateBridgeSyncPayload,
  validateOrderPaidData,
  validateRentReceiptData,
  validateServiceContractPaidData,
  isAllowedEvent,
} from "../lib/bridge-sync-validation.mjs";

// --- ALLOWED_EVENTS / isAllowedEvent ---
test("ALLOWED_EVENTS contains only implemented finance events", () => {
  assert.ok(ALLOWED_EVENTS.has("order.paid"));
  assert.ok(ALLOWED_EVENTS.has("payment.received"));
  assert.ok(ALLOWED_EVENTS.has("rent.receipt"));
  assert.ok(ALLOWED_EVENTS.has("hotel.booking.checked_out"));
  assert.ok(ALLOWED_EVENTS.has("pharmacy.sale.paid"));
  assert.ok(ALLOWED_EVENTS.has("service.contract.paid"));
  assert.equal(ALLOWED_EVENTS.size, 6);
  for (const event of ["hotel.booking", "rental.contract", "pharmacy.sale", "service.contract", "retail.sale", "quotation.created"]) {
    assert.equal(isAllowedEvent(event), false);
  }
});

test("isAllowedEvent accepts allowed and rejects unknown", () => {
  assert.equal(isAllowedEvent("order.paid"), true);
  assert.equal(isAllowedEvent("payment.received"), true);
  assert.equal(isAllowedEvent("foo.bar"), false);
  assert.equal(isAllowedEvent(""), false);
  assert.equal(isAllowedEvent(null), false);
});

// --- validateBridgeSyncPayload ---
test("validateBridgeSyncPayload rejects non-object body", () => {
  for (const b of [null, undefined, 42, "str", true, []]) {
    const r = validateBridgeSyncPayload(b);
    assert.equal(r.ok, false, `expected fail for ${JSON.stringify(b)}`);
  }
});

test("validateBridgeSyncPayload requires event", () => {
  const r = validateBridgeSyncPayload({ idempotency_key: "k", data: {} });
  assert.equal(r.ok, false);
  assert.match(r.error, /event is required/);
});

test("validateBridgeSyncPayload rejects unsupported event", () => {
  const r = validateBridgeSyncPayload({ event: "foo.bar", idempotency_key: "k", data: {} });
  assert.equal(r.ok, false);
  assert.match(r.error, /Unsupported event/);
});

test("validateBridgeSyncPayload requires idempotency_key", () => {
  const r = validateBridgeSyncPayload({ event: "order.paid", data: {} });
  assert.equal(r.ok, false);
  assert.match(r.error, /idempotency_key is required/);
});

test("validateBridgeSyncPayload requires data object", () => {
  for (const d of [undefined, null, "x", 5, true, []]) {
    const r = validateBridgeSyncPayload({ event: "order.paid", idempotency_key: "k", data: d });
    assert.equal(r.ok, false, `expected fail for data=${JSON.stringify(d)}`);
    assert.match(r.error, /data is required/);
  }
});

test("validateBridgeSyncPayload validates company_id", () => {
  const bad = validateBridgeSyncPayload({ event: "order.paid", idempotency_key: "k", data: {}, company_id: 0 });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /company_id must be a positive integer/);

  const bad2 = validateBridgeSyncPayload({ event: "order.paid", idempotency_key: "k", data: {}, company_id: "abc" });
  assert.equal(bad2.ok, false);

  const good = validateBridgeSyncPayload({ event: "order.paid", idempotency_key: "k", data: {}, company_id: 3 });
  assert.equal(good.ok, true);
  assert.equal(good.value.companyId, 3);
});

test("validateBridgeSyncPayload trims event and key", () => {
  const r = validateBridgeSyncPayload({ event: "  order.paid  ", idempotency_key: "  key-1  ", data: { a: 1 } });
  assert.equal(r.ok, true);
  assert.equal(r.value.event, "order.paid");
  assert.equal(r.value.idempotencyKey, "key-1");
  assert.deepEqual(r.value.data, { a: 1 });
});

test("validateBridgeSyncPayload allows missing company_id (session auth)", () => {
  const r = validateBridgeSyncPayload({ event: "order.paid", idempotency_key: "k", data: {} });
  assert.equal(r.ok, true);
  assert.equal(r.value.companyId, null);
});

// --- validateOrderPaidData ---
test("validateOrderPaidData rejects non-object", () => {
  for (const d of [null, undefined, "x", 5, true, []]) {
    const r = validateOrderPaidData(d);
    assert.equal(r.ok, false);
  }
});

test("validateOrderPaidData validates items", () => {
  const r = validateOrderPaidData({ items: "nope" });
  assert.equal(r.ok, false);
  assert.match(r.error, /items must be an array/);
  assert.equal(validateOrderPaidData({ items: [] }).ok, true);
});

test("validateOrderPaidData validates total", () => {
  assert.equal(validateOrderPaidData({ total: -1 }).ok, false);
  assert.equal(validateOrderPaidData({ total: "abc" }).ok, false);
  assert.equal(validateOrderPaidData({ total: Infinity }).ok, false);
  assert.equal(validateOrderPaidData({ total: 0 }).ok, true);
  assert.equal(validateOrderPaidData({ total: 12.5 }).ok, true);
  assert.equal(validateOrderPaidData({}).ok, true);
});

test("validateOrderPaidData validates order_id", () => {
  assert.equal(validateOrderPaidData({ order_id: { x: 1 } }).ok, false);
  assert.equal(validateOrderPaidData({ order_id: "abc" }).ok, true);
  assert.equal(validateOrderPaidData({ order_id: 42 }).ok, true);
  assert.equal(validateOrderPaidData({ order_id: null }).ok, true);
});

test("validateOrderPaidData validates payment_method", () => {
  assert.equal(validateOrderPaidData({ payment_method: "   " }).ok, false);
  assert.equal(validateOrderPaidData({ payment_method: "cash" }).ok, true);
});

// Note: auth (service token vs session) and idempotency (duplicate key -> existing record)
// are covered by integration/e2e: scripts/smoke-test-bridge.mjs and tests/integration.

// --- validateRentReceiptData (rent.receipt contract) ---
test("validateRentReceiptData requires a source receipt id", () => {
  assert.equal(validateRentReceiptData({ amount: 100 }).ok, false);
  assert.equal(validateRentReceiptData({ receipt_id: "  ", amount: 100 }).ok, false);
  assert.equal(validateRentReceiptData({ rent_id: 7, amount: 100 }).ok, true);
  assert.equal(validateRentReceiptData({ id: "r-1", amount: 100 }).ok, true);
});

test("validateRentReceiptData requires amount > 0", () => {
  assert.equal(validateRentReceiptData({ receipt_id: 1 }).ok, false);
  assert.equal(validateRentReceiptData({ receipt_id: 1, amount: 0 }).ok, false);
  assert.equal(validateRentReceiptData({ receipt_id: 1, amount: -5 }).ok, false);
  assert.equal(validateRentReceiptData({ receipt_id: 1, amount: "abc" }).ok, false);
});

test("validateRentReceiptData bounds VAT and WHT by amount", () => {
  assert.equal(validateRentReceiptData({ receipt_id: 1, amount: 100, vat_amount: 101 }).ok, false);
  assert.equal(validateRentReceiptData({ receipt_id: 1, amount: 100, wht_amount: 101 }).ok, false);
  assert.equal(validateRentReceiptData({ receipt_id: 1, amount: 100, vat_amount: 7, wht_amount: 5 }).ok, true);
});

test("validateRentReceiptData normalizes the payload", () => {
  const r = validateRentReceiptData({
    receipt_id: 42,
    amount: 1070,
    vat_amount: 70,
    paid_at: "2026-12-18T10:00:00Z",
    contract_id: "C-9",
    tenant_name: "ผู้เช่า",
    period: "2026-12",
  });
  assert.equal(r.ok, true);
  assert.equal(r.normalized.receiptId, "42");
  assert.equal(r.normalized.amount, 1070);
  assert.equal(r.normalized.vatAmount, 70);
  assert.equal(r.normalized.paidDate, "2026-12-18");
  assert.equal(r.normalized.contractId, "C-9");
  assert.equal(r.normalized.period, "2026-12");
  assert.equal(r.normalized.paymentMethod, "cash");
});

test("validateRentReceiptData rejects an invalid paid_at", () => {
  assert.equal(validateRentReceiptData({ receipt_id: 1, amount: 100, paid_at: "not-a-date" }).ok, false);
});

// --- validateServiceContractPaidData (service.contract.paid contract) ---
test("service.contract.paid requires a source contract id", () => {
  assert.equal(validateServiceContractPaidData({ amount: 100 }).ok, false);
  assert.equal(validateServiceContractPaidData({ contract_id: "  ", amount: 100 }).ok, false);
  assert.equal(validateServiceContractPaidData({ id: "c-1", amount: 100 }).ok, true);
});

test("service.contract.paid requires amount > 0 and bounds VAT by amount", () => {
  assert.equal(validateServiceContractPaidData({ contract_id: "c-1" }).ok, false);
  assert.equal(validateServiceContractPaidData({ contract_id: "c-1", amount: 0 }).ok, false);
  assert.equal(validateServiceContractPaidData({ contract_id: "c-1", amount: -5 }).ok, false);
  assert.equal(validateServiceContractPaidData({ contract_id: "c-1", amount: "abc" }).ok, false);
  assert.equal(validateServiceContractPaidData({ contract_id: "c-1", amount: 100, vat_amount: 101 }).ok, false);
  assert.equal(validateServiceContractPaidData({ contract_id: "c-1", amount: 100, vat_amount: 7 }).ok, true);
});

test("service.contract.paid normalizes the payload for invoice/journal apply", () => {
  const r = validateServiceContractPaidData({
    contract_id: "c-42",
    amount: 1070,
    vat_amount: 70,
    paid_at: "2026-12-20T10:00:00Z",
    payment_method: "qr",
    customer_name: "ลูกค้าสัญญา",
  });
  assert.equal(r.ok, true);
  assert.equal(r.normalized.contractId, "c-42");
  assert.equal(r.normalized.amount, 1070);
  assert.equal(r.normalized.vatAmount, 70);
  assert.equal(r.normalized.paidDate, "2026-12-20");
  assert.equal(r.normalized.paymentMethod, "qr");
  assert.equal(r.normalized.customerName, "ลูกค้าสัญญา");
  assert.equal(validateServiceContractPaidData({ contract_id: "c-1", amount: 100 }).normalized.paymentMethod, "cash");
  assert.equal(
    validateServiceContractPaidData({ contract_id: "c-1", amount: 100, customer_name: "x".repeat(300) })
      .normalized.customerName.length,
    200
  );
});

test("service.contract.paid rejects an invalid paid_at", () => {
  assert.equal(
    validateServiceContractPaidData({ contract_id: "c-1", amount: 100, paid_at: "not-a-date" }).ok,
    false
  );
});
