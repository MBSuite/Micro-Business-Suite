"use client";

import { useEffect, useState } from "react";
import EditInvoiceClient from "./EditInvoiceClient";

type Invoice = React.ComponentProps<typeof EditInvoiceClient>["invoice"];

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-gray-100 flex items-center justify-center">
      <div className="text-center">{children}</div>
    </main>
  );
}

/** Loads the invoice in the browser so the page shell paints immediately,
 * even when the serverless function or database is cold. */
export default function InvoiceEditLoader({ id }: { id: string }) {
  const [state, setState] = useState<"loading" | "ready" | "missing">("loading");
  const [invoice, setInvoice] = useState<Invoice | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`/api/invoices/${id}`, { signal: AbortSignal.timeout(15000) })
      .then(async (res) => {
        if (!active) return;
        if (!res.ok) {
          setState("missing");
          return;
        }
        const data = await res.json();
        setInvoice(data.invoice);
        setState("ready");
      })
      .catch(() => {
        if (active) setState("missing");
      });
    return () => {
      active = false;
    };
  }, [id]);

  if (state === "loading") {
    return (
      <Shell>
        <div className="mx-auto mb-3 h-12 w-12 animate-spin rounded-full border-4 border-blue-200 border-t-blue-600" />
        <p className="text-sm font-medium text-gray-500">กำลังโหลดใบแจ้งหนี้...</p>
      </Shell>
    );
  }

  if (state === "missing" || !invoice) {
    return (
      <Shell>
        <div className="rounded-lg bg-white p-8 text-center shadow">
          <p className="text-lg font-semibold text-gray-800">ไม่พบใบแจ้งหนี้</p>
          <p className="mt-1 text-sm text-gray-500">รายการนี้อาจถูกลบไปแล้ว หรือไม่ได้อยู่ในบริษัทของคุณ</p>
          <a href="/invoices" className="mt-4 inline-block rounded bg-blue-600 px-4 py-2 text-sm font-semibold text-white">
            กลับไปรายการใบแจ้งหนี้
          </a>
        </div>
      </Shell>
    );
  }

  return <EditInvoiceClient invoice={invoice} />;
}
