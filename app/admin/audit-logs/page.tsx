"use client";

import { useEffect, useState } from "react";
import { Shield, RefreshCw, ArrowLeft } from "lucide-react";
import Link from "next/link";

type AuditLog = {
  id: string | number;
  created_at: string;
  actor_user_id: string | null;
  actor_role: string | null;
  company_id: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  result: string;
  ip: string | null;
  meta: Record<string, unknown> | null;
};

export default function AuditLogsPage() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState("");

  const load = async (actionFilter = action) => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ limit: "100" });
      if (actionFilter.trim()) qs.set("action", actionFilter.trim());
      const res = await fetch(`/api/admin/audit-logs?${qs.toString()}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "โหลด audit logs ไม่สำเร็จ");
      setLogs(data.logs || []);
    } catch (e: any) {
      setError(e?.message || "โหลด audit logs ไม่สำเร็จ");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(""); }, []);

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/admin/modules" className="text-slate-500 hover:text-slate-900"><ArrowLeft size={18} /></Link>
          <div>
            <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2"><Shield size={22} /> Audit Logs</h1>
            <p className="text-sm text-slate-500">บันทึกเหตุการณ์สำคัญ (login/admin/bridge/config)</p>
          </div>
        </div>
        <button onClick={() => load()} className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border bg-white text-sm hover:bg-slate-50">
          <RefreshCw size={16} className={loading ? "animate-spin" : ""} /> รีเฟรช
        </button>
      </div>

      <div className="flex gap-2">
        <input value={action} onChange={(e) => setAction(e.target.value)} placeholder="กรอง action เช่น auth.login" className="border rounded-lg px-3 py-2 text-sm w-full max-w-sm" />
        <button onClick={() => load()} className="px-3 py-2 rounded-lg bg-slate-900 text-white text-sm">กรอง</button>
      </div>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 text-red-700 px-4 py-3 text-sm">{error}</div>}

      <div className="overflow-auto border rounded-xl bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="text-left px-3 py-2">เวลา</th>
              <th className="text-left px-3 py-2">Action</th>
              <th className="text-left px-3 py-2">ผล</th>
              <th className="text-left px-3 py-2">Actor</th>
              <th className="text-left px-3 py-2">Company</th>
              <th className="text-left px-3 py-2">Target</th>
              <th className="text-left px-3 py-2">IP</th>
            </tr>
          </thead>
          <tbody>
            {logs.map((l) => (
              <tr key={String(l.id)} className="border-t align-top">
                <td className="px-3 py-2 whitespace-nowrap">{new Date(l.created_at).toLocaleString("th-TH")}</td>
                <td className="px-3 py-2 font-mono text-xs">{l.action}</td>
                <td className="px-3 py-2">{l.result}</td>
                <td className="px-3 py-2">{l.actor_user_id || "-"} {l.actor_role ? `(${l.actor_role})` : ""}</td>
                <td className="px-3 py-2">{l.company_id || "-"}</td>
                <td className="px-3 py-2">{[l.target_type, l.target_id].filter(Boolean).join(":") || "-"}</td>
                <td className="px-3 py-2">{l.ip || "-"}</td>
              </tr>
            ))}
            {!loading && logs.length === 0 && (
              <tr><td colSpan={7} className="px-3 py-8 text-center text-slate-500">ไม่พบรายการ</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
