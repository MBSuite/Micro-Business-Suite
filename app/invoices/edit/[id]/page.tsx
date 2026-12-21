/* eslint-disable @typescript-eslint/no-explicit-any, react-hooks/set-state-in-effect */
import { query } from "@/lib/db";
import { auth } from "@/lib/auth";
import { Suspense } from "react";
import EditInvoiceClient from "./EditInvoiceClient";

export const dynamic = 'force-dynamic';

async function getInvoice(id: string) {
  try {
    const session = await auth();
    if (!session?.user?.id) return null;
    // One round-trip: the company scope comes from the user row inside the query
    // instead of a separate getUserCompanyId call (each query costs ~0.5-1s here).
    const res = await query(`
      SELECT i.*, c.name as customer_name 
      FROM invoices i 
      LEFT JOIN contacts c ON i.contact_id = c.id AND c.company_id = i.company_id
      WHERE i.id = $1
        AND i.company_id = (SELECT company_id FROM users WHERE id = $2 LIMIT 1)
    `, [id, session.user.id]);
    return res.rows[0];
  } catch (e) {
    return null;
  }
}

function InvoiceLoading() {
  return (
    <main className="min-h-screen bg-gray-100 flex items-center justify-center">
      <div className="text-center">
        <div className="mx-auto mb-3 h-12 w-12 animate-spin rounded-full border-4 border-blue-200 border-t-blue-600" />
        <p className="text-sm font-medium text-gray-500">กำลังโหลดใบแจ้งหนี้...</p>
      </div>
    </main>
  );
}

async function InvoiceEditLoader({ id }: { id: string }) {
  const invoice = await getInvoice(id);

  if (!invoice) {
    // Explicit UI instead of notFound(): the default not-found render left the
    // main area empty, which looked like a broken page.
    return (
      <main className="min-h-screen bg-gray-100 flex items-center justify-center">
        <div className="rounded-lg bg-white p-8 text-center shadow">
          <p className="text-lg font-semibold text-gray-800">ไม่พบใบแจ้งหนี้</p>
          <p className="mt-1 text-sm text-gray-500">รายการนี้อาจถูกลบไปแล้ว หรือไม่ได้อยู่ในบริษัทของคุณ</p>
          <a href="/invoices" className="mt-4 inline-block rounded bg-blue-600 px-4 py-2 text-sm font-semibold text-white">
            กลับไปรายการใบแจ้งหนี้
          </a>
        </div>
      </main>
    );
  }

  return <EditInvoiceClient invoice={invoice} />;
}

export default async function EditInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense fallback={<InvoiceLoading />}>
      <InvoiceEditLoader id={id} />
    </Suspense>
  );
}
