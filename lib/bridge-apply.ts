/* eslint-disable @typescript-eslint/no-explicit-any */
// lib/bridge-apply.ts
// Shared Bridge apply core (extracted from POST /api/bridge/sync).
// Used by the Bridge route AND the INTL PoC hub (order.paid domain-apply),
// so invoice/payment/journal treatment lives in exactly one place.
// VAT/accounting treatment is intentionally unchanged here; the tax
// redesign is scheduled separately (after 2026-12-17).
import { query } from "@/lib/db";
import { createJournalEntry, COA_ACCOUNTS } from "@/lib/journaling";

export type BridgeApplyResult =
  | { ok: true; idempotent?: false; syncId: number | null; result: Record<string, unknown> }
  | { ok: true; idempotent: true; syncId: number; result: unknown }
  | { ok: false; status: number; error: string };

// Contract for the Rental module's rent receipt event lives in
// lib/bridge-sync-validation.mjs (shared with the Bridge route).
import { validateRentReceiptData, validateHotelBookingCheckoutData, validatePharmacySalePaidData, validateServiceContractPaidData } from "@/lib/bridge-sync-validation.mjs";

async function nextInvoiceNumber(client: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> }, companyId: number): Promise<string> {
  let prefix = "INV";
  const { rows: s } = await client.query(
    `SELECT invoice_prefix FROM company_settings WHERE company_id = $1 LIMIT 1`,
    [companyId]
  );
  if (s.length > 0) prefix = s[0].invoice_prefix || "INV";
  const { rows: last } = await client.query(
    `SELECT invoice_number FROM invoices WHERE company_id = $2 AND invoice_number LIKE $1 ORDER BY id DESC LIMIT 1`,
    [`${prefix}%`, companyId]
  );
  let n = 1;
  if (last.length > 0) {
    const x = parseInt(String(last[0].invoice_number).replace(prefix, ""), 10);
    if (!isNaN(x)) n = x + 1;
  }
  return `${prefix}${String(n).padStart(3, "0")}`;
}

export async function applyBridgeSyncEvent(input: {
  event: string;
  idempotencyKey: string;
  companyId: number;
  data: any;
}): Promise<BridgeApplyResult> {
  const { event, idempotencyKey, companyId, data } = input;

  // Idempotency check. A previously *failed* attempt must be retryable, so its
  // log row is cleared and the event is processed again. Only a successful sync
  // short-circuits with the stored result.
  try {
    // idempotency key ต้อง scoped ตาม tenant มิเช่นนั้นบริษัทอื่นที่ส่ง key ซ้ำ
    // จะได้รับ result ของบริษัทเดิม (ดู migration add_bridge_sync_tenant_scope.sql)
    const { rows: existing } = await query(
      `SELECT id, status, result FROM bridge_sync_log
       WHERE idempotency_key = $1 AND company_id = $2 LIMIT 1`,
      [idempotencyKey, companyId]
    );
    if (existing.length > 0 && existing[0].status === "success") {
      return { ok: true, idempotent: true, syncId: existing[0].id, result: existing[0].result };
    }
    if (existing.length > 0) {
      await query(
        `DELETE FROM bridge_sync_log
         WHERE idempotency_key = $1 AND company_id = $2 AND status <> 'success'`,
        [idempotencyKey, companyId]
      );
    }
  } catch (e: any) {
    // ตารางอาจยังไม่มี หรือยังไม่ได้รัน migration ที่เพิ่ม company_id
    const message = String(e?.message || "");
    if (message.includes("bridge_sync_log") || message.includes("company_id")) {
      return { ok: false, status: 503, error: "bridge_sync_log is missing or not tenant-scoped. Run migrations add_bridge_sync_log.sql and add_bridge_sync_tenant_scope.sql first." };
    }
    return { ok: false, status: 500, error: message || "Idempotency check failed" };
  }

  const pool = (await import("@/lib/db")).default;
  const client = await pool.connect();
  let syncId: number | null = null;
  try {
    await client.query("BEGIN");

    // Process event
    let result: any = {};
    if (event === "order.paid" || event === "payment.received") {
      const orderId = data.order_id || data.id || null;
      const items = Array.isArray(data.items) ? data.items : [];
      const tableNumber = data.table_number || data.table || null;
      const paymentMethod = String(data.payment_method || "cash");
      const paidAt = data.paid_at ? new Date(data.paid_at) : new Date();
      const paidDate = paidAt.toISOString().split("T")[0];

      // subtotal
      let subtotal = 0;
      for (const it of items) subtotal += Number(it.qty || 0) * Number(it.price || 0);
      if (subtotal === 0 && data.total) subtotal = Number(data.total);
      const vatRate = 7;
      const vat = (subtotal * vatRate) / 100;
      const total = subtotal + vat;
      const netAmount = subtotal;

      // invoice number
      const invoiceNumber = await nextInvoiceNumber(client, companyId);

      const { rows: inv } = await client.query(
        `INSERT INTO invoices (invoice_number, contact_id, net_amount, vat_amount, status, due_date, created_at, issue_date, company_id, discount_amount)
         VALUES ($1,NULL,$2,$3,'paid',CURRENT_DATE,NOW(),$4,$5,0) RETURNING id`,
        [invoiceNumber, netAmount, vat, paidDate, companyId]
      );
      const invoiceId = inv[0].id;

      for (const it of items) {
        // Module product ids are UUIDs in their own database; Core's
        // invoice_items.product_id is an INTEGER FK to Core products. Never
        // pass a module id through: keep it null and rely on the description.
        const rawProductId = it.product_id;
        const productId =
          rawProductId !== null && rawProductId !== undefined && /^[0-9]+$/.test(String(rawProductId))
            ? Number(rawProductId)
            : null;
        await client.query(
          `INSERT INTO invoice_items (invoice_id, product_id, description, quantity, unit_price, total_price) VALUES ($1,$2,$3,$4,$5,$6)`,
          [invoiceId, productId, it.product_name || it.description || "item", Number(it.qty || 0), Number(it.price || 0), Number(it.qty || 0) * Number(it.price || 0)]
        );
      }

      // payment record
      const paymentNo = `BRG-${invoiceId}`;
      await client.query(
        `INSERT INTO payments (payment_no, payment_date, contact_id, invoice_id, amount, payment_method, status, wht_amount, company_id)
         VALUES ($1,$2,NULL,$3,$4,$5,'completed',0,$6)`,
        [paymentNo, paidDate, invoiceId, total, paymentMethod, companyId]
      );

      // journal entries: debit cash, credit revenue + VAT
      const revenueRes = await createJournalEntry(
        {
          entry_date: paidDate,
          journal_type: "sales",
          reference_type: "invoice",
          reference_id: invoiceId,
          description: `รายได้จาก Suite order #${orderId || invoiceNumber}`,
          debit_account_id: COA_ACCOUNTS.CASH,
          credit_account_id: COA_ACCOUNTS.SALES_REVENUE,
          amount: netAmount,
          document_number: invoiceNumber,
          notes: `bridge sync ${idempotencyKey}`,
        },
        { query: client.query.bind(client) },
        companyId
      );
      if (!revenueRes.success) throw new Error(revenueRes.error || "Revenue journal failed");

      if (vat > 0) {
        const vatRes = await createJournalEntry(
          {
            entry_date: paidDate,
            journal_type: "sales",
            reference_type: "invoice",
            reference_id: invoiceId,
            description: `ภาษีขายจาก Suite order #${orderId || invoiceNumber}`,
            debit_account_id: COA_ACCOUNTS.CASH,
            credit_account_id: COA_ACCOUNTS.VAT_PAYABLE,
            amount: vat,
            vat_rate: vatRate,
            vat_amount: vat,
            document_number: invoiceNumber,
            notes: `bridge sync ${idempotencyKey}`,
          },
          { query: client.query.bind(client) },
          companyId
        );
        if (!vatRes.success) throw new Error(vatRes.error || "VAT journal failed");
      }

      result = {
        invoice_id: invoiceId,
        invoice_number: invoiceNumber,
        net_amount: netAmount,
        vat_amount: vat,
        total,
        payment_no: paymentNo,
        order_id: orderId,
        table_number: tableNumber,
      };
    } else if (event === "rent.receipt") {
      const parsed = validateRentReceiptData(data);
      if (!parsed.ok || !parsed.normalized) {
        throw new Error(parsed.ok ? "rent.receipt payload is invalid" : parsed.error);
      }
      const rent = parsed.normalized;
      const netAmount = rent.amount - rent.vatAmount;

      const invoiceNumber = await nextInvoiceNumber(client, companyId);
      const description = rent.period
        ? `ค่าเช่า ${rent.period}${rent.tenantName ? ` — ${rent.tenantName}` : ""}`
        : `ค่าเช่า${rent.tenantName ? ` — ${rent.tenantName}` : ""}`;

      const { rows: inv } = await client.query(
        `INSERT INTO invoices (invoice_number, contact_id, net_amount, vat_amount, status, due_date, created_at, issue_date, company_id, discount_amount)
         VALUES ($1,NULL,$2,$3,'paid',CURRENT_DATE,NOW(),$4,$5,0) RETURNING id`,
        [invoiceNumber, netAmount, rent.vatAmount, rent.paidDate, companyId]
      );
      const invoiceId = inv[0].id;

      await client.query(
        `INSERT INTO invoice_items (invoice_id, product_id, description, quantity, unit_price, total_price) VALUES ($1,NULL,$2,1,$3,$3)`,
        [invoiceId, description, netAmount]
      );

      const paymentNo = `BRG-RENT-${invoiceId}`;
      await client.query(
        `INSERT INTO payments (payment_no, payment_date, contact_id, invoice_id, amount, payment_method, status, wht_amount, company_id)
         VALUES ($1,$2,NULL,$3,$4,$5,'completed',$6,$7)`,
        [paymentNo, rent.paidDate, invoiceId, rent.amount, rent.paymentMethod, rent.whtAmount, companyId]
      );

      const revenueRes = await createJournalEntry(
        {
          entry_date: rent.paidDate,
          journal_type: "sales",
          reference_type: "invoice",
          reference_id: invoiceId,
          description,
          debit_account_id: COA_ACCOUNTS.CASH,
          credit_account_id: COA_ACCOUNTS.SALES_REVENUE,
          amount: netAmount,
          document_number: invoiceNumber,
          notes: `bridge sync ${idempotencyKey}`,
        },
        { query: client.query.bind(client) },
        companyId
      );
      if (!revenueRes.success) throw new Error(revenueRes.error || "Rent revenue journal failed");

      if (rent.vatAmount > 0) {
        const vatRes = await createJournalEntry(
          {
            entry_date: rent.paidDate,
            journal_type: "sales",
            reference_type: "invoice",
            reference_id: invoiceId,
            description: `ภาษีขายค่าเช่า${rent.period ? ` ${rent.period}` : ""}`,
            debit_account_id: COA_ACCOUNTS.CASH,
            credit_account_id: COA_ACCOUNTS.VAT_PAYABLE,
            amount: rent.vatAmount,
            vat_rate: 7,
            vat_amount: rent.vatAmount,
            document_number: invoiceNumber,
            notes: `bridge sync ${idempotencyKey}`,
          },
          { query: client.query.bind(client) },
          companyId
        );
        if (!vatRes.success) throw new Error(vatRes.error || "Rent VAT journal failed");
      }

      result = {
        invoice_id: invoiceId,
        invoice_number: invoiceNumber,
        net_amount: netAmount,
        vat_amount: rent.vatAmount,
        wht_amount: rent.whtAmount,
        total: rent.amount,
        payment_no: paymentNo,
        receipt_id: rent.receiptId,
        contract_id: rent.contractId,
      };
    } else if (event === "hotel.booking.checked_out") {
      const parsed = validateHotelBookingCheckoutData(data);
      if (!parsed.ok || !parsed.normalized) {
        throw new Error(parsed.ok ? "hotel.booking.checked_out payload is invalid" : parsed.error);
      }
      const stay = parsed.normalized;
      const netAmount = stay.amount - stay.vatAmount;

      const invoiceNumber = await nextInvoiceNumber(client, companyId);
      const description = `ค่าห้อง${stay.roomNumber ? ` ${stay.roomNumber}` : ""}${stay.guestName ? ` — ${stay.guestName}` : ""}${stay.checkOut ? ` (เช็กเอาต์ ${stay.checkOut})` : ""}`;

      const { rows: inv } = await client.query(
        `INSERT INTO invoices (invoice_number, contact_id, net_amount, vat_amount, status, due_date, created_at, issue_date, company_id, discount_amount)
         VALUES ($1,NULL,$2,$3,'paid',CURRENT_DATE,NOW(),$4,$5,0) RETURNING id`,
        [invoiceNumber, netAmount, stay.vatAmount, stay.paidDate, companyId]
      );
      const invoiceId = inv[0].id;

      await client.query(
        `INSERT INTO invoice_items (invoice_id, product_id, description, quantity, unit_price, total_price) VALUES ($1,NULL,$2,1,$3,$3)`,
        [invoiceId, description, netAmount]
      );

      const paymentNo = `BRG-HOTEL-${invoiceId}`;
      await client.query(
        `INSERT INTO payments (payment_no, payment_date, contact_id, invoice_id, amount, payment_method, status, wht_amount, company_id)
         VALUES ($1,$2,NULL,$3,$4,$5,'completed',0,$6)`,
        [paymentNo, stay.paidDate, invoiceId, stay.amount, stay.paymentMethod, companyId]
      );

      const revenueRes = await createJournalEntry(
        {
          entry_date: stay.paidDate,
          journal_type: "sales",
          reference_type: "invoice",
          reference_id: invoiceId,
          description,
          debit_account_id: COA_ACCOUNTS.CASH,
          credit_account_id: COA_ACCOUNTS.SALES_REVENUE,
          amount: netAmount,
          document_number: invoiceNumber,
          notes: `bridge sync ${idempotencyKey}`,
        },
        { query: client.query.bind(client) },
        companyId
      );
      if (!revenueRes.success) throw new Error(revenueRes.error || "Hotel revenue journal failed");

      if (stay.vatAmount > 0) {
        const vatRes = await createJournalEntry(
          {
            entry_date: stay.paidDate,
            journal_type: "sales",
            reference_type: "invoice",
            reference_id: invoiceId,
            description: `ภาษีขายค่าห้อง${stay.roomNumber ? ` ${stay.roomNumber}` : ""}`,
            debit_account_id: COA_ACCOUNTS.CASH,
            credit_account_id: COA_ACCOUNTS.VAT_PAYABLE,
            amount: stay.vatAmount,
            vat_rate: 7,
            vat_amount: stay.vatAmount,
            document_number: invoiceNumber,
            notes: `bridge sync ${idempotencyKey}`,
          },
          { query: client.query.bind(client) },
          companyId
        );
        if (!vatRes.success) throw new Error(vatRes.error || "Hotel VAT journal failed");
      }

      result = {
        invoice_id: invoiceId,
        invoice_number: invoiceNumber,
        net_amount: netAmount,
        vat_amount: stay.vatAmount,
        total: stay.amount,
        payment_no: paymentNo,
        booking_id: stay.bookingId,
        room_number: stay.roomNumber,
      };
    } else if (event === "pharmacy.sale.paid") {
      const parsed = validatePharmacySalePaidData(data);
      if (!parsed.ok || !parsed.normalized) {
        throw new Error(parsed.ok ? "pharmacy.sale.paid payload is invalid" : parsed.error);
      }
      const sale = parsed.normalized;
      const netAmount = sale.amount - sale.vatAmount;

      const invoiceNumber = await nextInvoiceNumber(client, companyId);
      const description = `ขายหน้าร้าน (Pharmacy) #${sale.orderId}`;

      const { rows: inv } = await client.query(
        `INSERT INTO invoices (invoice_number, contact_id, net_amount, vat_amount, status, due_date, created_at, issue_date, company_id, discount_amount)
         VALUES ($1,NULL,$2,$3,'paid',CURRENT_DATE,NOW(),$4,$5,0) RETURNING id`,
        [invoiceNumber, netAmount, sale.vatAmount, sale.paidDate, companyId]
      );
      const invoiceId = inv[0].id;

      await client.query(
        `INSERT INTO invoice_items (invoice_id, product_id, description, quantity, unit_price, total_price) VALUES ($1,NULL,$2,1,$3,$3)`,
        [invoiceId, description, netAmount]
      );

      const paymentNo = `BRG-PHARM-${invoiceId}`;
      await client.query(
        `INSERT INTO payments (payment_no, payment_date, contact_id, invoice_id, amount, payment_method, status, wht_amount, company_id)
         VALUES ($1,$2,NULL,$3,$4,$5,'completed',0,$6)`,
        [paymentNo, sale.paidDate, invoiceId, sale.amount, sale.paymentMethod, companyId]
      );

      const revenueRes = await createJournalEntry(
        {
          entry_date: sale.paidDate,
          journal_type: "sales",
          reference_type: "invoice",
          reference_id: invoiceId,
          description,
          debit_account_id: COA_ACCOUNTS.CASH,
          credit_account_id: COA_ACCOUNTS.SALES_REVENUE,
          amount: netAmount,
          document_number: invoiceNumber,
          notes: `bridge sync ${idempotencyKey}`,
        },
        { query: client.query.bind(client) },
        companyId
      );
      if (!revenueRes.success) throw new Error(revenueRes.error || "Pharmacy revenue journal failed");

      if (sale.vatAmount > 0) {
        const vatRes = await createJournalEntry(
          {
            entry_date: sale.paidDate,
            journal_type: "sales",
            reference_type: "invoice",
            reference_id: invoiceId,
            description: `ภาษีขายขายหน้าร้าน (Pharmacy)`,
            debit_account_id: COA_ACCOUNTS.CASH,
            credit_account_id: COA_ACCOUNTS.VAT_PAYABLE,
            amount: sale.vatAmount,
            vat_rate: 7,
            vat_amount: sale.vatAmount,
            document_number: invoiceNumber,
            notes: `bridge sync ${idempotencyKey}`,
          },
          { query: client.query.bind(client) },
          companyId
        );
        if (!vatRes.success) throw new Error(vatRes.error || "Pharmacy VAT journal failed");
      }

      result = {
        invoice_id: invoiceId,
        invoice_number: invoiceNumber,
        net_amount: netAmount,
        vat_amount: sale.vatAmount,
        total: sale.amount,
        payment_no: paymentNo,
        order_id: sale.orderId,
      };
    } else if (event === "service.contract.paid") {
      const parsed = validateServiceContractPaidData(data);
      if (!parsed.ok || !parsed.normalized) {
        throw new Error(parsed.ok ? "service.contract.paid payload is invalid" : parsed.error);
      }
      const svc = parsed.normalized;
      const netAmount = svc.amount - svc.vatAmount;

      const invoiceNumber = await nextInvoiceNumber(client, companyId);
      const description = `ค่าบริการ${svc.customerName ? ` — ${svc.customerName}` : ""} (สัญญา ${svc.contractId})`;

      const { rows: inv } = await client.query(
        `INSERT INTO invoices (invoice_number, contact_id, net_amount, vat_amount, status, due_date, created_at, issue_date, company_id, discount_amount)
         VALUES ($1,NULL,$2,$3,'paid',CURRENT_DATE,NOW(),$4,$5,0) RETURNING id`,
        [invoiceNumber, netAmount, svc.vatAmount, svc.paidDate, companyId]
      );
      const invoiceId = inv[0].id;

      await client.query(
        `INSERT INTO invoice_items (invoice_id, product_id, description, quantity, unit_price, total_price) VALUES ($1,NULL,$2,1,$3,$3)`,
        [invoiceId, description, netAmount]
      );

      const paymentNo = `BRG-SVC-${invoiceId}`;
      await client.query(
        `INSERT INTO payments (payment_no, payment_date, contact_id, invoice_id, amount, payment_method, status, wht_amount, company_id)
         VALUES ($1,$2,NULL,$3,$4,$5,'completed',0,$6)`,
        [paymentNo, svc.paidDate, invoiceId, svc.amount, svc.paymentMethod, companyId]
      );

      const revenueRes = await createJournalEntry(
        {
          entry_date: svc.paidDate,
          journal_type: "sales",
          reference_type: "invoice",
          reference_id: invoiceId,
          description,
          debit_account_id: COA_ACCOUNTS.CASH,
          credit_account_id: COA_ACCOUNTS.SALES_REVENUE,
          amount: netAmount,
          document_number: invoiceNumber,
          notes: `bridge sync ${idempotencyKey}`,
        },
        { query: client.query.bind(client) },
        companyId
      );
      if (!revenueRes.success) throw new Error(revenueRes.error || "Service revenue journal failed");

      if (svc.vatAmount > 0) {
        const vatRes = await createJournalEntry(
          {
            entry_date: svc.paidDate,
            journal_type: "sales",
            reference_type: "invoice",
            reference_id: invoiceId,
            description: `ภาษีขายค่าบริการ`,
            debit_account_id: COA_ACCOUNTS.CASH,
            credit_account_id: COA_ACCOUNTS.VAT_PAYABLE,
            amount: svc.vatAmount,
            vat_rate: 7,
            vat_amount: svc.vatAmount,
            document_number: invoiceNumber,
            notes: `bridge sync ${idempotencyKey}`,
          },
          { query: client.query.bind(client) },
          companyId
        );
        if (!vatRes.success) throw new Error(vatRes.error || "Service VAT journal failed");
      }

      result = {
        invoice_id: invoiceId,
        invoice_number: invoiceNumber,
        net_amount: netAmount,
        vat_amount: svc.vatAmount,
        total: svc.amount,
        payment_no: paymentNo,
        contract_id: svc.contractId,
      };
    }

    // Insert idempotency log
    const { rows: logRows } = await client.query(
      `INSERT INTO bridge_sync_log (idempotency_key, event, company_id, status, result)
       VALUES ($1,$2,$3,'success',$4) RETURNING id`,
      [idempotencyKey, event, companyId, JSON.stringify(result)]
    );
    syncId = logRows[0].id;

    await client.query("COMMIT");

    return { ok: true, syncId, result };
  } catch (e: any) {
    try { await client.query("ROLLBACK"); } catch {}
    // คำขอพร้อมกันของ tenant เดียวกันอาจชน unique index หลังผ่าน check ก่อนหน้า
    // ถ้าอีกฝั่ง commit สำเร็จแล้วให้คืนผลเดิมแทนการรายงาน failure
    if (e?.code === "23505" && String(e?.constraint || "").includes("tenant_idempotency")) {
      try {
        const { rows: committed } = await query(
          `SELECT id, result FROM bridge_sync_log
           WHERE company_id = $1 AND idempotency_key = $2 AND status = 'success' LIMIT 1`,
          [companyId, idempotencyKey]
        );
        if (committed.length > 0) {
          return { ok: true, idempotent: true, syncId: committed[0].id, result: committed[0].result };
        }
      } catch {}
    }
    // Record failure (best effort)
    try {
      await query(
        `INSERT INTO bridge_sync_log (idempotency_key, event, company_id, status, error)
         VALUES ($1,$2,$3,'failed',$4)`,
        [idempotencyKey, event, companyId, String(e?.message || e)]
      );
    } catch {}
    console.error("Bridge sync error:", e);
    return { ok: false, status: 500, error: e?.message || "Sync failed" };
  } finally {
    client.release();
  }
}
