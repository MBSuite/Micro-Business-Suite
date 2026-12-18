/* eslint-disable @typescript-eslint/no-explicit-any, react-hooks/set-state-in-effect */
"use client";

import { useEffect, useMemo, useState } from "react";
import Image from "next/image";
import {
  Building2, Copy, RefreshCw, PauseCircle, PlayCircle,
  History, Plus, Users, CalendarClock, AlertTriangle, TrendingUp, X,
} from "lucide-react";
import { getModuleBrand } from "@/lib/module-logos";

type Customer = {
  id: number;
  name: string;
  plan_type: string;
  max_users: number;
  subscription_status: string;
  expiry_date: string | null;
  license_key: string | null;
  trial_end: string | null;
  customer_name: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  price_amount: number | string;
  price_currency: string;
  last_renewed_at: string | null;
  created_at: string;
  notes: string | null;
  user_count: number | string;
  event_count: number | string;
  total_paid: number | string;
  business_type?: string | null;
};

type SubscriptionEvent = {
  id: number;
  action: string;
  license_type: string | null;
  expires_at: string | null;
  max_users: number | null;
  amount: number | null;
  notes: string | null;
  created_at: string;
};

type UserRow = {
  id: number;
  name: string | null;
  email: string;
  role: string;
  status: string | null;
  created_at: string;
};

const MBA_ADMIN_URL = process.env.NEXT_PUBLIC_MBA_ADMIN_URL;

function fmtDate(v?: string | null): string {
  if (!v) return "—";
  return new Date(v).toLocaleDateString("th-TH", {
    day: "2-digit", month: "short", year: "numeric",
  });
}
function fmtMoney(n: number | string | undefined | null): string {
  const num = Number(n || 0);
  return num.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function tierBadge(tier: string): string {
  const t = String(tier || "").toUpperCase();
  const color: Record<string, string> = {
    TRIAL: "bg-slate-100 text-slate-600",
    STANDARD: "bg-cyan-100 text-cyan-700",
    PROFESSIONAL: "bg-violet-100 text-violet-700",
    ENTERPRISE: "bg-rose-100 text-rose-700",
  };
  return color[t] || "bg-slate-100 text-slate-600";
}

export default function AdminCustomersPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [error, setError] = useState("");
  const [nowTs, setNowTs] = useState(0);
  const [filter, setFilter] = useState("all");

  const [detailId, setDetailId] = useState<number | null>(null);
  const [details, setDetails] = useState<{ customer: Customer; events: SubscriptionEvent[]; users: UserRow[] } | null>(null);

  // สร้างลูกค้าใหม่ผ่านฟอร์ม (ไม่ใช้ window.prompt) — validation ฝั่ง client + แสดง error จาก API
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState("");
  const [createMaxUsers, setCreateMaxUsers] = useState("2");
  const [createErr, setCreateErr] = useState("");

  const warn = (msg: string) => window.confirm(msg);

  const load = async () => {
    setLoading(true); setError(""); setNowTs(Date.now());
    try {
      const res = await fetch("/api/admin/customers");
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "โหลดข้อมูลไม่สำเร็จ");
      setCustomers(data.customers || []);
    } catch (e: any) {
      setError(e instanceof Error ? e.message : "เกิดข้อผิดพลาด");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/admin/customers");
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || "โหลดข้อมูลไม่สำเร็จ");
        if (active) {
          setCustomers(data.customers || []);
          setNowTs(Date.now());
        }
      } catch (e: any) {
        if (active) setError(e instanceof Error ? e.message : "เกิดข้อผิดพลาด");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  const summary = useMemo(() => {
    const active = customers.filter((c) => String(c.subscription_status).toLowerCase() === "active");
    const mrr = active.reduce((s, c) => s + Number(c.price_amount || 0), 0);
    const now = nowTs;
    const plus30 = now + 30 * 864e5;
    const expiring = active.filter((c) => c.expiry_date && new Date(c.expiry_date).getTime() <= plus30 && new Date(c.expiry_date).getTime() > now);
    const overdue = active.filter((c) => c.expiry_date && new Date(c.expiry_date).getTime() < now);
    const trials = customers.filter((c) => String(c.plan_type).toUpperCase() === "TRIAL");
    return { mrr, active: active.length, expiring, overdue, trials: trials.length };
  }, [customers, nowTs]);

  const visible = useMemo(() => {
    if (filter === "paid") return customers.filter((c) => String(c.plan_type).toUpperCase() !== "TRIAL" && c.license_key);
    if (filter === "trial") return customers.filter((c) => String(c.plan_type).toUpperCase() === "TRIAL");
    if (filter === "expiring") return customers.filter((c) => c.expiry_date && new Date(c.expiry_date).getTime() <= nowTs + 30 * 864e5);
    if (filter === "suspended") return customers.filter((c) => String(c.subscription_status).toLowerCase() === "suspended");
    return customers;
  }, [customers, filter, nowTs]);

  const copyKey = async (key?: string | null) => {
    if (!key) return;
    try { await navigator.clipboard.writeText(key); alert("คัดลอก license key แล้ว"); }
    catch { prompt("คัดลอก license key:", key); }
  };

  const onToggleSuspend = async (c: Customer) => {
    const toSuspend = String(c.subscription_status).toLowerCase() !== "suspended";
    if (!warn(toSuspend ? `ระงับการใช้งานของ "${c.name}"?` : `ปลดล็อกการใช้งานของ "${c.name}"?`)) return;
    setSaving(true); setError("");
    try {
      const res = await fetch(`/api/admin/customers/${c.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: toSuspend ? "SUSPEND" : "RESUME" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "ดำเนินการไม่สำเร็จ");
      await load();
    } catch (e: any) {
      setError(e instanceof Error ? e.message : "เกิดข้อผิดพลาด");
    } finally { setSaving(false); }
  };

  const onCreateCustomer = () => {
    setCreateName(""); setCreateMaxUsers("2"); setCreateErr(""); setCreateOpen(true);
  };

  const submitCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = createName.trim();
    const maxUsers = Number(createMaxUsers);
    if (name.length < 2) { setCreateErr("กรุณากรอกชื่อบริษัท/ลูกค้าอย่างน้อย 2 ตัวอักษร"); return; }
    if (!Number.isInteger(maxUsers) || maxUsers < 1 || maxUsers > 50) { setCreateErr("จำนวนผู้ใช้ต้องเป็นจำนวนเต็ม 1–50"); return; }
    setSaving(true); setCreateErr("");
    try {
      const res = await fetch("/api/admin/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, plan_type: "TRIAL", max_users: maxUsers }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "สร้างไม่สำเร็จ");
      setCreateOpen(false);
      await load();
    } catch (e: any) {
      setCreateErr(e instanceof Error ? e.message : "เกิดข้อผิดพลาด");
    } finally { setSaving(false); }
  };

  const openDetail = async (id: number) => {
    setDetailId(id); setDetails(null); setError("");
    try {
      const res = await fetch(`/api/admin/customers/${id}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "โหลดรายละเอียดไม่สำเร็จ");
      setDetails(data);
    } catch (e: any) {
      setError(e instanceof Error ? e.message : "เกิดข้อผิดพลาด");
    }
  };

  return (
    <main className="p-6 md:p-8 min-h-screen bg-[#f4f6f9]">
      <div className="max-w-6xl mx-auto space-y-8">
        {/* Header */}
        <div className="bg-white rounded-2xl border border-slate-100 p-6 md:p-8 shadow-sm flex items-center justify-between flex-wrap gap-4">
          <div>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight flex items-center gap-3">
              <Building2 className="text-indigo-600" /> ลูกค้า & Subscription
            </h1>
            <p className="text-slate-500 text-sm mt-2">
              Customer & Subscription Console — เฉพาะผู้ดูแลระบบสูงสุด · ดูสถานะ license อย่างเดียว
            </p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => load()}
              disabled={loading || saving}
              className="h-11 px-5 rounded-xl bg-slate-100 text-slate-700 text-sm font-black flex items-center gap-2 disabled:opacity-50"
            >
              <RefreshCw size={16} className={loading ? "animate-spin" : ""} /> รีโหลด
            </button>
            <button
              onClick={onCreateCustomer}
              disabled={saving}
              className="h-11 px-5 rounded-xl bg-indigo-600 text-white text-sm font-black flex items-center gap-2 disabled:opacity-50"
            >
              <Plus size={16} /> สร้างลูกค้า
            </button>
          </div>
        </div>

        {/* Summary cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <SummaryCard icon={<TrendingUp className="text-emerald-600" />} label="MRR (โดยประมาณ)" value={`฿ ${fmtMoney(summary.mrr)}`} />
          <SummaryCard icon={<Building2 className="text-indigo-600" />} label="ลูกค้า Active" value={`${summary.active} ราย`} />
          <SummaryCard icon={<CalendarClock className="text-amber-600" />} label="หมดอายุใน 30 วัน" value={`${summary.expiring.length} ราย`} danger={summary.expiring.length > 0} />
          <SummaryCard icon={<AlertTriangle className={summary.overdue.length ? "text-rose-600" : "text-slate-400"} />} label="เกินกำหนด (Active)" value={`${summary.overdue.length} ราย`} danger={summary.overdue.length > 0} />
        </div>

        {error && (
          <div className="bg-rose-50 border border-rose-200 text-rose-700 text-sm font-bold px-4 py-3 rounded-xl">{error}</div>
        )}

        <div className="bg-indigo-50 border border-indigo-100 text-indigo-800 text-sm font-bold px-4 py-3 rounded-xl">
          การออก/ต่อ license ย้ายไปจัดการที่ Micro-Business-Admin แล้ว — หน้านี้แสดงสถานะ license แบบอ่านอย่างเดียว
          {MBA_ADMIN_URL ? (
            <>
              {" "}·{" "}
              <a href={MBA_ADMIN_URL} target="_blank" rel="noreferrer" className="underline">
                เปิด Micro-Business-Admin
              </a>
            </>
          ) : null}
        </div>

        {/* Filter chips */}
        {!loading && (
          <div className="flex gap-2 flex-wrap">
            {[
              ["all", `ทั้งหมด (${customers.length})`],
              ["paid", `มี license (${customers.filter((c) => String(c.plan_type).toUpperCase() !== "TRIAL" && c.license_key).length})`],
              ["trial", `Trial (${summary.trials})`],
              ["expiring", `ใกล้หมดอายุ (${summary.expiring.length})`],
              ["suspended", `ถูกระงับ (${customers.filter((c) => String(c.subscription_status).toLowerCase() === "suspended").length})`],
            ].map(([key, label]) => (
              <button
                key={key}
                onClick={() => setFilter(key)}
                className={`h-9 px-4 rounded-full text-xs font-black transition-all ${filter === key ? "bg-slate-900 text-white" : "bg-white text-slate-500 border border-slate-200"}`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {/* Table */}
        {loading ? (
          <div className="bg-white rounded-2xl border border-slate-100 p-6 text-sm font-bold text-slate-500">กำลังโหลด...</div>
        ) : visible.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-100 p-10 text-center text-sm font-bold text-slate-400">
            ไม่พบลูกค้าในหมวดนี้
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-100 overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-slate-50 text-slate-500 text-left text-xs uppercase tracking-wider">
                    <th className="px-4 py-3 font-black">บริษัท/ลูกค้า</th>
                    <th className="px-4 py-3 font-black">แผน/สถานะ</th>
                    <th className="px-4 py-3 font-black">Business Type</th>
                    <th className="px-4 py-3 font-black">ผู้ใช้</th>
                    <th className="px-4 py-3 font-black">License</th>
                    <th className="px-4 py-3 font-black">หมดอายุ/Trial</th>
                    <th className="px-4 py-3 font-black text-right">ราคา/เดือน</th>
                    <th className="px-4 py-3 font-black">การจัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visible.map((c) => {
                    const suspended = String(c.subscription_status).toLowerCase() === "suspended";
                    const trial = String(c.plan_type).toUpperCase() === "TRIAL";
                    return (
                      <tr key={c.id} className="hover:bg-slate-50/60">
                        <td className="px-4 py-3">
                          <button onClick={() => openDetail(c.id)} className="text-left group">
                            <div className="font-black text-slate-800 group-hover:text-indigo-600">{c.name}</div>
                            <div className="text-xs text-slate-400">{c.customer_email || "—"}</div>
                          </button>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-col gap-1">
                            <span className={`inline-flex w-fit px-2.5 py-0.5 rounded-full text-[11px] font-black ${tierBadge(c.plan_type)}`}>
                              {trial ? "Trial" : String(c.plan_type).toUpperCase()}
                            </span>
                            <span className={`inline-flex w-fit text-[11px] font-black items-center gap-1 ${suspended ? "text-rose-600" : "text-emerald-600"}`}>
                              <span className={`w-1.5 h-1.5 rounded-full ${suspended ? "bg-rose-500" : "bg-emerald-500"}`} />
                              {suspended ? "ถูกระงับ" : String(c.subscription_status)}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs font-bold text-slate-500 capitalize">
                          <span className="inline-flex items-center gap-2">
                            {(() => {
                              const brand = getModuleBrand(c.business_type);
                              return brand ? (
                                <Image
                                  src={brand.logo}
                                  alt={`โลโก้ ${brand.name}`}
                                  width={20}
                                  height={20}
                                  className="h-5 w-5 object-contain"
                                />
                              ) : null;
                            })()}
                            {c.business_type || "general"}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-600 font-bold">{c.user_count}/{c.max_users}</td>
                        <td className="px-4 py-3">
                          {c.license_key ? (
                            <div className="flex flex-col gap-1">
                              <button
                                onClick={() => copyKey(c.license_key)}
                                className="flex items-center gap-2 text-xs font-black text-slate-600 hover:text-indigo-600 w-fit"
                              >
                                <span className="font-mono bg-slate-100 px-2 py-1 rounded-lg">MBS...{c.license_key.slice(-6)}</span>
                                <Copy size={13} />
                              </button>
                              {c.expiry_date && new Date(c.expiry_date).getTime() < nowTs ? (
                                <span className="text-[10px] font-black text-rose-600">หมดอายุ {fmtDate(c.expiry_date)}</span>
                              ) : c.expiry_date ? (
                                <span className="text-[10px] font-black text-slate-400">หมดอายุ {fmtDate(c.expiry_date)}</span>
                              ) : (
                                <span className="text-[10px] font-black text-emerald-600">ใช้งานได้ (ไม่มีวันหมดอายุ)</span>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400 font-bold">ยังไม่มี license</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs font-bold text-slate-500">
                          {trial ? <>Trial ถึง {fmtDate(c.trial_end)}</> : fmtDate(c.expiry_date)}
                          <div className="text-[10px] text-slate-400">ต่ออายุล่าสุด {fmtDate(c.last_renewed_at)}</div>
                        </td>
                        <td className="px-4 py-3 text-right font-black text-slate-700">
                          {c.price_currency} {fmtMoney(c.price_amount)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex gap-2 flex-wrap">
                            <button
                              onClick={() => onToggleSuspend(c)}
                              disabled={saving}
                              className={`h-9 px-3 rounded-lg text-xs font-black flex items-center gap-1.5 ${suspended ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100" : "bg-slate-100 text-slate-600 hover:bg-rose-50 hover:text-rose-600"}`}
                            >
                              {suspended ? <><PlayCircle size={13} /> ปลดล็อก</> : <><PauseCircle size={13} /> ระงับ</>}
                            </button>
                            <button
                              onClick={() => openDetail(c.id)}
                              className="h-9 px-3 rounded-lg text-xs font-black text-slate-500 hover:bg-slate-100 flex items-center gap-1.5"
                            >
                              <History size={13} /> ประวัติ
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {createOpen && (
        <div className="fixed inset-0 z-[200] bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={submitCreateCustomer} className="bg-white rounded-2xl shadow-2xl w-full max-w-md">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
              <div>
                <h2 className="text-lg font-black text-slate-900">สร้างลูกค้าใหม่</h2>
                <p className="text-xs text-slate-400 font-bold">สร้างพร้อม Trial 30 วัน</p>
              </div>
              <button type="button" onClick={() => setCreateOpen(false)} className="p-2 hover:bg-slate-100 rounded-xl" aria-label="ปิด"><X size={18} /></button>
            </div>
            <div className="p-6 space-y-4">
              <label className="block">
                <span className="text-xs font-black text-slate-500 uppercase tracking-wider">ชื่อบริษัท/ลูกค้า *</span>
                <input
                  autoFocus
                  value={createName}
                  onChange={(e) => setCreateName(e.target.value)}
                  maxLength={120}
                  className="mt-1.5 w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  placeholder="เช่น บริษัท ตัวอย่าง จำกัด"
                />
              </label>
              <label className="block">
                <span className="text-xs font-black text-slate-500 uppercase tracking-wider">จำนวนผู้ใช้สูงสุด *</span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={createMaxUsers}
                  onChange={(e) => setCreateMaxUsers(e.target.value)}
                  className="mt-1.5 w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <span className="text-xs text-slate-400 font-bold">1–50 คน</span>
              </label>
              {createErr && <div className="bg-rose-50 border border-rose-200 text-rose-700 text-sm font-bold px-4 py-3 rounded-xl">{createErr}</div>}
            </div>
            <div className="flex justify-end gap-2 px-6 py-4 border-t border-slate-100">
              <button type="button" onClick={() => setCreateOpen(false)} className="h-11 px-5 rounded-xl bg-slate-100 text-slate-700 text-sm font-black">ยกเลิก</button>
              <button type="submit" disabled={saving} className="h-11 px-5 rounded-xl bg-indigo-600 text-white text-sm font-black disabled:opacity-50">
                {saving ? "กำลังสร้าง..." : "สร้างลูกค้า"}
              </button>
            </div>
          </form>
        </div>
      )}

      {detailId !== null && (
        <DetailModal
          customer={details?.customer || null}
          events={details?.events || []}
          users={details?.users || []}
          loading={!details}
          onClose={() => { setDetailId(null); setDetails(null); }}
          onCopyKey={copyKey}
          onReload={() => { if (detailId) openDetail(detailId); }}
        />
      )}
    </main>
  );
}

function SummaryCard({ icon, label, value, danger }: { icon: React.ReactNode; label: string; value: string; danger?: boolean }) {
  return (
    <div className="bg-white rounded-2xl border border-slate-100 p-5 shadow-sm">
      <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-400">
        {icon} {label}
      </div>
      <div className={`text-2xl font-black mt-2 tracking-tight ${danger ? "text-rose-600" : "text-slate-900"}`}>{value}</div>
    </div>
  );
}

// ============  Modal: รายละเอียด + ประวัติ ============
function DetailModal({ customer, events, users, loading, onClose, onCopyKey, onReload }: {
  customer: Customer | null;
  events: SubscriptionEvent[];
  users: UserRow[];
  loading: boolean;
  onClose: () => void;
  onCopyKey: (k?: string | null) => void;
  onReload: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[200] bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl my-8">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <div>
            <h2 className="text-lg font-black text-slate-900">{customer?.name || "กำลังโหลด..."}</h2>
            <p className="text-xs text-slate-400 font-bold">รายละเอียดและประวัติ Subscription</p>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-slate-100 rounded-xl"><X size={18} /></button>
        </div>

        <div className="p-6 space-y-6">
          {loading && <div className="text-sm font-bold text-slate-400">กำลังโหลด...</div>}
          {customer && (
            <BusinessTypeControl customer={customer} onReload={onReload} />
          )}
          {customer?.license_key && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-black text-slate-400 uppercase tracking-widest mb-2">License Key</div>
              <div className="flex items-center gap-2">
                <code className="font-mono text-xs break-all text-slate-800 flex-1">{customer.license_key}</code>
                <button onClick={() => onCopyKey(customer.license_key)} className="h-9 px-3 rounded-lg bg-indigo-600 text-white text-xs font-black flex items-center gap-1.5">
                  <Copy size={13} /> คัดลอก
                </button>
              </div>
            </div>
          )}

          {users.length > 0 && (
            <div>
              <div className="text-xs font-black text-slate-400 uppercase tracking-widest mb-2 flex items-center gap-1.5">
                <Users size={13} /> ผู้ใช้ในบริษัท
              </div>
              <div className="space-y-1.5 text-sm">
                {users.map((u) => (
                  <div key={u.id} className="flex items-center justify-between border border-slate-100 rounded-lg px-3 py-2">
                    <div>
                      <div className="font-bold text-slate-700">{u.email}</div>
                      <div className="text-xs text-slate-400">{u.name} · {u.role}</div>
                    </div>
                    <span className={`text-[11px] font-black px-2 py-0.5 rounded-full ${String(u.status).toLowerCase() === "active" ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"} capitalize`}>
                      {String(u.status || "unknown").toLowerCase()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="text-xs font-black text-slate-400 uppercase tracking-widest mb-2 flex items-center gap-1.5">
              <History size={13} /> ประวัติ subscription ({events.length})
            </div>
            {events.length === 0 ? (
              <div className="text-sm text-slate-400 font-bold">ยังไม่มีประวัติ</div>
            ) : (
              <div className="space-y-2">
                {events.map((ev) => (
                  <div key={ev.id} className="border border-slate-100 rounded-xl p-3 text-sm flex items-start justify-between gap-3">
                    <div>
                      <span className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-black mr-2 ${ev.action === "ISSUE" ? "bg-emerald-100 text-emerald-700" : ev.action === "RENEW" ? "bg-cyan-100 text-cyan-700" : ev.action === "SUSPEND" ? "bg-rose-100 text-rose-700" : ev.action === "RESUME" ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>
                        {ev.action}
                      </span>
                      <span className="font-bold text-slate-700">{ev.license_type || "—"} · {ev.max_users ? `${ev.max_users} user` : ""}</span>
                      <div className="text-xs text-slate-400 mt-1">{ev.notes || "—"}</div>
                    </div>
                    <div className="text-right text-xs font-bold text-slate-400 shrink-0">
                      {ev.amount ? `฿ ${fmtMoney(ev.amount)}` : ""}
                      <div className="flex items-center gap-1 justify-end text-[10px]">{ev.expires_at && <><CalendarClock size={10} /> {fmtDate(ev.expires_at)}</>}</div>
                      <div>{fmtDate(ev.created_at)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function BusinessTypeControl({ customer, onReload }: { customer: Customer; onReload: () => void }) {
  const [type, setType] = useState(customer.business_type || "general");
  const [busy, setBusy] = useState(false);

  useEffect(() => { setType(customer.business_type || "general"); }, [customer.business_type]);

  const save = async () => {
    if (type === (customer.business_type || "general")) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/customers/${customer.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ business_type: type }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "บันทึกไม่สำเร็จ");
      alert("เปลี่ยนประเภทธุรกิจและติดตั้งโมดูลเรียบร้อย");
      onReload();
    } catch (e: any) {
      alert(e instanceof Error ? e.message : "เกิดข้อผิดพลาด");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border border-slate-100 rounded-xl px-4 py-3 space-y-2">
      <div className="text-xs font-black text-slate-400 uppercase tracking-widest">Business Type (ประเภทธุรกิจ)</div>
      <div className="flex items-center gap-2">
        <select value={type} onChange={(e) => setType(e.target.value)} className="flex-1 h-9 px-3 border border-slate-200 rounded-lg text-sm">
          <option value="general">ทั่วไป (General)</option>
          <option value="retail">ร้านค้าปลีก (Retail)</option>
          <option value="fnb">ร้านอาหาร/คาเฟ่ (F&B)</option>
          <option value="pharmacy">ร้านขายยา (Pharmacy)</option>
          <option value="service">ธุรกิจบริการ (Service)</option>
          <option value="rental">ธุรกิจเช่าระยะยาว (Rental)</option>
          <option value="hotel">ที่พัก/โรงแรม (Hotel)</option>
        </select>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white">
          {(() => {
            const brand = getModuleBrand(type);
            return brand ? (
              <Image
                src={brand.logo}
                alt={`โลโก้ ${brand.name}`}
                width={26}
                height={26}
                className="h-6 w-6 object-contain"
              />
            ) : (
              <Building2 size={16} className="text-slate-300" />
            );
          })()}
        </span>
        <button onClick={save} disabled={busy || type === (customer.business_type || "general")} className="h-9 px-4 bg-indigo-600 text-white rounded-lg text-xs font-black disabled:opacity-50">
          {busy ? "กำลังบันทึก..." : "บันทึก (auto-install pack)"}
        </button>
      </div>
      <div className="text-[10px] text-slate-400">ปัจจุบัน: {customer.business_type || "general"} — เปลี่ยนแล้วระบบจะติดตั้ง plugin pack ที่ตรงให้อัตโนมัติ</div>
    </div>
  );
}

function InfoCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-slate-100 rounded-xl px-3 py-2.5">
      <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">{label}</div>
      <div className="font-bold text-slate-700 mt-0.5 break-words">{value}</div>
    </div>
  );
}