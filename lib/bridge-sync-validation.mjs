// lib/bridge-sync-validation.mjs
// Pure validation helpers for /api/bridge/sync (testable via node:test).

export const ALLOWED_EVENTS = new Set(["order.paid", "payment.received", "rent.receipt", "hotel.booking.checked_out", "pharmacy.sale.paid", "service.contract.paid"]);

export function validateBridgeSyncPayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Invalid JSON body" };
  }

  const event = String(body.event ?? "").trim();
  const idempotencyKey = String(body.idempotency_key ?? "").trim();

  if (!event) return { ok: false, error: "event is required" };
  if (!ALLOWED_EVENTS.has(event)) return { ok: false, error: `Unsupported event: ${event}` };
  if (!idempotencyKey) return { ok: false, error: "idempotency_key is required" };
  if (!body.data || typeof body.data !== "object" || Array.isArray(body.data)) {
    return { ok: false, error: "data is required" };
  }

  let companyId = null;
  if (body.company_id !== undefined && body.company_id !== null && body.company_id !== "") {
    const c = Number(body.company_id);
    if (!Number.isInteger(c) || c < 1) {
      return { ok: false, error: "company_id must be a positive integer" };
    }
    companyId = c;
  }

  return {
    ok: true,
    value: { event, idempotencyKey, companyId, data: body.data },
  };
}

export function validateOrderPaidData(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "data is required" };
  }
  if (data.items !== undefined && !Array.isArray(data.items)) {
    return { ok: false, error: "items must be an array" };
  }
  if (data.total !== undefined && data.total !== null) {
    const t = Number(data.total);
    if (!Number.isFinite(t) || t < 0) {
      return { ok: false, error: "total must be a non-negative number" };
    }
  }
  if (data.order_id !== undefined && data.order_id !== null) {
    const t = typeof data.order_id;
    if (t !== "string" && t !== "number") {
      return { ok: false, error: "order_id must be string or number" };
    }
  }
  if (data.payment_method !== undefined && data.payment_method !== null) {
    const m = String(data.payment_method).trim();
    if (!m) return { ok: false, error: "payment_method cannot be empty" };
  }
  return { ok: true };
}

export function isAllowedEvent(event) {
  return ALLOWED_EVENTS.has(String(event ?? "").trim());
}

// Contract for the Rental module's rent receipt event.
// Required: a source receipt id and a positive amount. VAT is optional and is
// never inferred (residential rent is commonly VAT-exempt; commercial rent is
// not), so net revenue = amount - vat_amount. WHT is only recorded when sent.
export function validateRentReceiptData(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "data is required" };
  }
  const receiptId = data.receipt_id ?? data.rent_id ?? data.id;
  if (receiptId === undefined || receiptId === null || String(receiptId).trim() === "") {
    return { ok: false, error: "rent.receipt requires receipt_id (or rent_id/id)" };
  }
  const amount = Number(data.amount ?? data.total ?? 0);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: "rent.receipt requires amount > 0" };
  }
  const vatAmount = Math.max(0, Number(data.vat_amount || 0));
  if (!Number.isFinite(vatAmount) || vatAmount > amount) {
    return { ok: false, error: "rent.receipt vat_amount must be between 0 and amount" };
  }
  const whtAmount = Math.max(0, Number(data.wht_amount || 0));
  if (!Number.isFinite(whtAmount) || whtAmount > amount) {
    return { ok: false, error: "rent.receipt wht_amount must be between 0 and amount" };
  }
  const paidAt = data.paid_at ? new Date(data.paid_at) : new Date();
  if (Number.isNaN(paidAt.getTime())) {
    return { ok: false, error: "rent.receipt paid_at is not a valid date" };
  }
  return {
    ok: true,
    normalized: {
      receiptId: String(receiptId),
      amount,
      vatAmount,
      whtAmount,
      paidDate: paidAt.toISOString().split("T")[0],
      paymentMethod: String(data.payment_method || "cash"),
      contractId: data.contract_id ? String(data.contract_id) : null,
      tenantName: data.tenant_name ? String(data.tenant_name).slice(0, 200) : null,
      period: data.period ? String(data.period).slice(0, 40) : null,
    },
  };
}

/**
 * hotel.booking.checked_out — hotel guest checked out and the room charge was
 * settled at the front desk. Amount includes VAT when the branch records it;
 * Core never infers VAT.
 */
export function validateHotelBookingCheckoutData(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "data is required" };
  }
  const bookingId = data.booking_id ?? data.id;
  if (bookingId === undefined || bookingId === null || String(bookingId).trim() === "") {
    return { ok: false, error: "hotel.booking.checked_out requires booking_id" };
  }
  const amount = Number(data.amount ?? data.total ?? 0);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: "hotel.booking.checked_out requires amount > 0" };
  }
  const vatAmount = Math.max(0, Number(data.vat_amount || 0));
  if (!Number.isFinite(vatAmount) || vatAmount > amount) {
    return { ok: false, error: "hotel.booking.checked_out vat_amount must be between 0 and amount" };
  }
  const paidAt = data.paid_at ? new Date(data.paid_at) : new Date();
  if (Number.isNaN(paidAt.getTime())) {
    return { ok: false, error: "hotel.booking.checked_out paid_at is not a valid date" };
  }
  return {
    ok: true,
    normalized: {
      bookingId: String(bookingId),
      amount,
      vatAmount,
      paidDate: paidAt.toISOString().split("T")[0],
      paymentMethod: String(data.payment_method || "cash"),
      guestName: data.guest_name ? String(data.guest_name).slice(0, 200) : null,
      roomNumber: data.room_number ? String(data.room_number).slice(0, 50) : null,
      checkOut: data.check_out ? String(data.check_out).slice(0, 40) : null,
    },
  };
}

/** pharmacy.sale.paid — counter sale settled in the pharmacy POS. */
export function validatePharmacySalePaidData(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "data is required" };
  }
  const orderId = data.order_id ?? data.id;
  if (orderId === undefined || orderId === null || String(orderId).trim() === "") {
    return { ok: false, error: "pharmacy.sale.paid requires order_id" };
  }
  const amount = Number(data.amount ?? data.total ?? 0);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: "pharmacy.sale.paid requires amount > 0" };
  }
  const vatAmount = Math.max(0, Number(data.vat_amount || 0));
  if (!Number.isFinite(vatAmount) || vatAmount > amount) {
    return { ok: false, error: "pharmacy.sale.paid vat_amount must be between 0 and amount" };
  }
  const paidAt = data.paid_at ? new Date(data.paid_at) : new Date();
  if (Number.isNaN(paidAt.getTime())) {
    return { ok: false, error: "pharmacy.sale.paid paid_at is not a valid date" };
  }
  return {
    ok: true,
    normalized: {
      orderId: String(orderId),
      amount,
      vatAmount,
      paidDate: paidAt.toISOString().split("T")[0],
      paymentMethod: String(data.payment_method || "cash"),
    },
  };
}

/** service.contract.paid - a service contract was settled at the branch. */
export function validateServiceContractPaidData(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "data is required" };
  }
  const contractId = data.contract_id ?? data.id;
  if (contractId === undefined || contractId === null || String(contractId).trim() === "") {
    return { ok: false, error: "service.contract.paid requires contract_id" };
  }
  const amount = Number(data.amount ?? data.total ?? 0);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: "service.contract.paid requires amount > 0" };
  }
  const vatAmount = Math.max(0, Number(data.vat_amount || 0));
  if (!Number.isFinite(vatAmount) || vatAmount > amount) {
    return { ok: false, error: "service.contract.paid vat_amount must be between 0 and amount" };
  }
  const paidAt = data.paid_at ? new Date(data.paid_at) : new Date();
  if (Number.isNaN(paidAt.getTime())) {
    return { ok: false, error: "service.contract.paid paid_at is not a valid date" };
  }
  return {
    ok: true,
    normalized: {
      contractId: String(contractId),
      amount, vatAmount,
      paidDate: paidAt.toISOString().split("T")[0],
      paymentMethod: String(data.payment_method || "cash"),
      customerName: data.customer_name ? String(data.customer_name).slice(0, 200) : null,
    },
  };
}
