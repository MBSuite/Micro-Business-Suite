/* eslint-disable @typescript-eslint/no-explicit-any, react-hooks/set-state-in-effect */
"use server";

import { query } from "@/lib/db";
import { revalidatePath } from "next/cache";
import { createExpenseJournalEntry, createReceiptJournalEntry } from "@/lib/journaling";
import { auth, getUserCompanyId } from "@/lib/auth";
import { assertCompanyQuota } from "@/lib/company-gate";

async function quotaOrError(): Promise<{ ok: boolean; error?: string }> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, error: "กรุณาเข้าสู่ระบบก่อนบันทึก" };
  const q = await assertCompanyQuota(session.user.id);
  return q.ok ? { ok: true } : { ok: false, error: q.error };
}

export async function createPaymentVoucher(data: any) {
  const gate = await quotaOrError();
  if (!gate.ok) return { success: false, error: gate.error };
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "กรุณาเข้าสู่ระบบก่อนบันทึก" };
  const companyId = await getUserCompanyId(session.user.id);

  const pool = (await import("@/lib/db")).default;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    
    const res = await client.query(
      `INSERT INTO payment_vouchers (
        voucher_no, payee_name, issue_date, amount, payment_method, 
        status, receipt_url, vat_amount, tax_id, expense_id, vendor_id, wht_amount, company_id
      ) 
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
      [
        data.voucher_no, 
        data.payee_name, 
        data.issue_date, 
        data.amount, 
        data.payment_method, 
        data.status, 
        data.receipt_url || null,
        data.vat_amount || 0,
        data.tax_id || null,
        data.expense_id || null,
        data.vendor_id || null,
        data.withholding_amount || 0,
        companyId,
      ]
    );
    const voucherId = res.rows[0].id;

    if (data.expense_id) {
      await client.query("UPDATE expenses SET status = 'paid' WHERE id = $1 AND company_id = $2", [data.expense_id, companyId]);
    }

    const journalResult = await createExpenseJournalEntry(
      voucherId,
      data.vendor_id || 0, 
      Number(data.amount),
      Number(data.vat_amount || 0),
      data.category || "อื่นๆ",
      data.issue_date,
      Number(data.withholding_amount || 0),
      client,
      companyId
    );

    if (!journalResult.success) {
      throw new Error(`Auto-Journal failed: ${journalResult.error}`);
    }

    await client.query("COMMIT");
    revalidatePath("/vouchers");
    revalidatePath("/expenses");
    revalidatePath("/journals");
    return { success: true, id: voucherId };
  } catch (error: any) {
    try { await client.query("ROLLBACK"); } catch {}
    console.error("Voucher Error:", error);
    return { success: false, error: error.message };
  } finally {
    client.release();
  }
}

export async function createPayment(data: any) {
  const gate = await quotaOrError();
  if (!gate.ok) return { success: false, error: gate.error };
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "กรุณาเข้าสู่ระบบก่อนบันทึก" };
  const companyId = await getUserCompanyId(session.user.id);

  const pool = (await import("@/lib/db")).default;
  const client = await pool.connect();
  try {
    // Schema is created by migrations (scripts/bootstrap-init-db.mjs). Runtime only verifies it.
    const schemaRes = await client.query(`
      SELECT COUNT(*)::int AS count
      FROM information_schema.columns
      WHERE (table_name = 'payments' AND column_name IN (
        'payment_no', 'invoice_id', 'amount', 'payment_date', 'payment_method',
        'status', 'notes', 'wht_amount', 'vat_amount', 'updated_at'
      ))
         OR (table_name = 'invoices' AND column_name = 'is_service')
    `);
    if (Number(schemaRes.rows[0]?.count || 0) !== 11) {
      return { success: false, error: "Payments schema is missing. Run database bootstrap first." };
    }

    await client.query("BEGIN");
    
    let vatAmount = 0;
    let isService = false;
    
    if (data.invoiceId) {
      // Tenant-scope (BACKLOG P3/P4, 2026-12-16): ห้ามบันทึกชำระ/เปลี่ยนสถานะ invoice ข้ามบริษัท
      // pattern เดียวกับ markInvoiceAsPaid/updateInvoice — เช็คเจ้าของก่อนแตะข้อมูล
      const own = await client.query("SELECT company_id FROM invoices WHERE id = $1", [data.invoiceId]);
      if (own.rows.length === 0 || Number(own.rows[0]?.company_id ?? 0) !== companyId) {
        await client.query("ROLLBACK");
        return { success: false, error: "ไม่พบเอกสาร" };
      }
      const invRes = await client.query("SELECT vat_amount, is_service FROM invoices WHERE id = $1 AND company_id = $2", [data.invoiceId, companyId]);
      if (invRes.rows.length > 0) {
        vatAmount = Number(invRes.rows[0].vat_amount || 0);
        isService = invRes.rows[0].is_service === true;
      }
      await client.query("UPDATE invoices SET status = 'paid' WHERE id = $1 AND company_id = $2", [data.invoiceId, companyId]);
    }
    
    const res = await client.query(
      `INSERT INTO payments (
        payment_no, invoice_id, amount, payment_date, 
        payment_method, status, notes, vat_amount, wht_amount, company_id
      ) 
       VALUES ($1, $2, $3, $4, $5, 'completed', $6, $7, $8, $9) RETURNING id`,
      [
        data.reference, 
        data.invoiceId || null, 
        data.amount, 
        data.date, 
        data.paymentMethod, 
        data.description || null,
        vatAmount,
        Number(data.withholdingAmount || 0),
        companyId,
      ]
    );
    const paymentId = res.rows[0].id;
    
    const journalResult = await createReceiptJournalEntry(
      paymentId,
      data.reference,
      Number(data.contactId),
      Number(data.amount),
      data.date,
      client,
      Number(data.withholdingAmount || 0),
      vatAmount,
      isService,
      companyId
    );

    if (!journalResult.success) {
      throw new Error(`Auto-Journal failed: ${journalResult.error}`);
    }

    await client.query("COMMIT");
    revalidatePath("/payments");
    revalidatePath("/invoices");
    revalidatePath("/journals");
    return { success: true, id: paymentId };
  } catch (error: any) {
    try { await client.query("ROLLBACK"); } catch {}
    console.error("Payment Error:", error);
    return { success: false, error: error.message };
  } finally {
    client.release();
  }
}

export async function markInvoiceAsPaid(id: number | string) {
  const gate = await quotaOrError();
  if (!gate.ok) return { success: false, error: gate.error };
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "กรุณาเข้าสู่ระบบก่อนบันทึก" };
  const companyId = await getUserCompanyId(session.user.id);

  try {
    const own = await query("SELECT company_id FROM invoices WHERE id = $1", [id]);
    if (own.rows.length === 0 || Number(own.rows[0]?.company_id ?? 0) !== companyId) {
      return { success: false, error: "ไม่พบเอกสาร" };
    }
    await query("UPDATE invoices SET status = 'paid' WHERE id = $1", [id]);
    revalidatePath("/invoices");
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function getPaymentVouchers() {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "กรุณาเข้าสู่ระบบก่อนบันทึก" };
  try {
    const companyId = await getUserCompanyId(session.user.id);
    const { rows } = await query(`SELECT * FROM payment_vouchers WHERE company_id = $1 ORDER BY issue_date DESC`, [companyId]);
    return { success: true, data: rows };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function getInvoiceItems(id: string | number) {
  // Tenant-scope (BACKLOG P3/P4, 2026-12-16): ต้องมี session และ invoice ต้องเป็นของบริษัทเดียวกันเท่านั้น
  // (ไฟล์นี้คือตัวที่ app/actions barrel export ไปใช้จริง — EditInvoiceClient เรียกผ่าน "@/app/actions")
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "กรุณาเข้าสู่ระบบก่อนบันทึก" };
  const companyId = await getUserCompanyId(session.user.id);
  try {
    const own = await query("SELECT company_id FROM invoices WHERE id = $1", [id]);
    if (own.rows.length === 0 || Number(own.rows[0]?.company_id ?? 0) !== companyId) {
      return { success: false, error: "ไม่พบเอกสาร" };
    }
    const { rows } = await query(`SELECT * FROM invoice_items WHERE invoice_id = $1 ORDER BY id ASC`, [id]);
    return { success: true, data: rows };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}
