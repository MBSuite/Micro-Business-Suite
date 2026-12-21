"use client";

import { useCallback, useEffect, useState } from "react";

type Subscription = {
  stripe_subscription_id: string;
  status: string;
  price_id: string | null;
  quantity: number;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
};

const statusLabel: Record<string, string> = {
  active: "ใช้งานอยู่",
  trialing: "ทดลองใช้",
  past_due: "ค้างชำระ",
  unpaid: "ยังไม่ชำระ",
  canceled: "ยกเลิกแล้ว",
  incomplete: "รอชำระเงิน",
  incomplete_expired: "หมดอายุการชำระ",
  paused: "พักอยู่",
};

export default function BillingPage() {
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/billing/status");
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "โหลดสถานะไม่สำเร็จ");
        return;
      }
      setSubscriptions(data.subscriptions || []);
    } catch {
      setError("เชื่อมต่อระบบไม่สำเร็จ");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("checkout") === "success") {
      setNotice("ชำระเงินสำเร็จ ระบบจะอัปเดตสถานะเมื่อ Stripe แจ้งกลับ");
    } else if (params.get("checkout") === "cancel") {
      setNotice("ยกเลิกการชำระเงินแล้ว");
    }
    void load();
  }, [load]);

  async function startCheckout() {
    setStarting(true);
    setError(null);
    try {
      const res = await fetch("/api/billing/checkout", { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.url) {
        setError(data.error || "เริ่มชำระเงินไม่สำเร็จ");
        return;
      }
      window.location.href = data.url;
    } catch {
      setError("เชื่อมต่อระบบไม่สำเร็จ");
    } finally {
      setStarting(false);
    }
  }

  const active = subscriptions.find((s) => s.status === "active" || s.status === "trialing");

  async function openPortal() {
    setStarting(true);
    setError(null);
    try {
      const res = await fetch("/api/billing/portal", { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.url) {
        setError(data.error || "เปิดหน้าจัดการไม่สำเร็จ");
        return;
      }
      window.location.href = data.url;
    } catch {
      setError("เชื่อมต่อระบบไม่สำเร็จ");
    } finally {
      setStarting(false);
    }
  }

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-10">
      <section className="mx-auto max-w-2xl space-y-6 rounded-2xl border bg-white p-6 shadow-sm">
        <header>
          <h1 className="text-2xl font-bold text-gray-900">ค่าบริการและใบเสร็จ</h1>
          <p className="mt-1 text-sm text-gray-500">
            ชำระค่าบริการรายเดือนต่อสาขา ระบบจะเปิดใช้งาน license ให้หลังชำระเงินสำเร็จ
          </p>
        </header>

        {notice && (
          <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900" role="status">
            {notice}
          </div>
        )}
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
            {error}
          </div>
        )}

        {loading ? (
          <p className="text-sm text-gray-500">กำลังโหลด...</p>
        ) : active ? (
          <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
            <p className="font-semibold">✓ มีค่าบริการที่ใช้งานอยู่</p>
            <p>สถานะ: {statusLabel[active.status] ?? active.status}</p>
            {active.current_period_end && (
              <p>ต่ออายุถัดไป: {new Date(active.current_period_end).toLocaleDateString("th-TH")}</p>
            )}
            {active.cancel_at_period_end && <p>จะสิ้นสุดเมื่อหมดรอบปัจจุบัน</p>}
          </div>
        ) : (
          <p className="text-sm text-gray-600">ยังไม่มีค่าบริการที่ใช้งานอยู่</p>
        )}

        {subscriptions.length > 1 && (
          <ul className="space-y-1 text-xs text-gray-500">
            {subscriptions.map((s) => (
              <li key={s.stripe_subscription_id}>
                {s.stripe_subscription_id.slice(0, 12)}… · {statusLabel[s.status] ?? s.status}
              </li>
            ))}
          </ul>
        )}

        <button
          onClick={() => void startCheckout()}
          disabled={starting}
          className="min-h-11 w-full rounded-xl bg-blue-600 px-4 font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {starting ? "กำลังเปิดหน้าชำระเงิน..." : active ? "ต่ออายุ / เพิ่มสาขา" : "ชำระค่าบริการรายเดือน"}
        </button>

        {subscriptions.length > 0 && (
          <button
            onClick={() => void openPortal()}
            disabled={starting}
            className="min-h-11 w-full rounded-xl border border-gray-300 px-4 font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            จัดการบัตร / ยกเลิกการต่ออายุ
          </button>
        )}

        <p className="text-center text-xs text-gray-400">
          การชำระเงินดำเนินการโดย Stripe · ไม่มีการเก็บข้อมูลบัตรในระบบของเรา
        </p>
      </section>
    </main>
  );
}
