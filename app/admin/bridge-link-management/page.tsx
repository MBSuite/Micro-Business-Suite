"use client";

import { useEffect, useState } from "react";
import { Link2, Trash2, Plus, Copy } from "lucide-react";

type BridgeKey = {
  id: number;
  company_id: number;
  label: string | null;
  created_at: string;
  revoked_at: string | null;
};

type LinkedShop = {
  module: string;
  shop_code: string;
  shop_name: string;
  company_id: string;
  company_name: string;
  status: "active" | "inactive";
  linked_at: string;
};

const MODULES = ["service", "retail", "rental", "hotel", "fnb", "pharmacy"];

export default function BridgeLinkManagementPage() {
  const [loading, setLoading] = useState(true);
  const [linkedShops, setLinkedShops] = useState<LinkedShop[]>([]);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [error, setError] = useState<string>("");
  const [showCreateCode, setShowCreateCode] = useState(false);
  const [creatingCode, setCreatingCode] = useState(false);
  const [newCode, setNewCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [selectedModule, setSelectedModule] = useState("retail");
  const [copied, setCopied] = useState(false);
  const [bridgeKeys, setBridgeKeys] = useState<BridgeKey[]>([]);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [issuingKey, setIssuingKey] = useState(false);
  const [keyLabel, setKeyLabel] = useState("");

  const loadData = async () => {
    setLoading(true);
    setError("");
    try {
      const linkedRes = await fetch("/api/bridge/link/list");
      if (!linkedRes.ok) throw new Error("โหลดข้อมูลไม่สำเร็จ");
      const linkedData = await linkedRes.json();
      setLinkedShops(linkedData.links || []);
      const keyRes = await fetch("/api/bridge/credentials");
      if (keyRes.ok) {
        const keyData = await keyRes.json();
        setBridgeKeys(keyData.credentials || []);
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "เกิดข้อผิดพลาด";
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const init = async () => {
      await loadData();
    };
    init();
  }, []);

  const onCreateCode = async () => {
    setCreatingCode(true);
    setError("");
    setNewCode(null);
    try {
      const res = await fetch("/api/bridge/link/code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ module: selectedModule }),
      });
      const data = await res.json();
      if (!res.ok) {
        let message = data?.error || "สร้างรหัสลิงก์ไม่สำเร็จ";
        if (data?.error_code === "RATE_LIMITED") {
          message = "สร้างรหัสลิงก์บ่อยเกินไป ลองใหม่ภายหลัง";
        } else if (data?.error_code === "TENANT_MISMATCH") {
          message = "ไม่มี Core company สำหรับโมดูลนี้";
        } else if (data?.error_code === "LINK_TABLE_MISSING") {
          message = "ไม่พบตารางการเชื่อมต่อ";
        } else if (res.status === 401) {
          message = "ไม่ได้รับอนุญาต (401)";
        } else if (res.status === 403) {
          message = "ห้ามเข้าถึง (403)";
        }
        throw new Error(message);
      }
      setNewCode({
        code: data.code,
        // API ส่งมาเป็น expires_at (snake_case) — เดิมอ่าน expiresAt แล้วได้ undefined → "Invalid Date"
        expiresAt: data.expiresAt ?? data.expires_at,
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "เกิดข้อผิดพลาด";
      setError(message);
    } finally {
      setCreatingCode(false);
    }
  };

  const onCopyCode = async () => {
    if (!newCode) return;
    await navigator.clipboard.writeText(newCode.code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const onIssueKey = async () => {
    setIssuingKey(true);
    setError("");
    setNewKey(null);
    try {
      const res = await fetch("/api/bridge/credentials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: keyLabel.trim() || null }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "สร้างคีย์ไม่สำเร็จ");
      setNewKey(data.key);
      setKeyLabel("");
      await loadData();
    } catch (error: unknown) {
      setError(error instanceof Error ? error.message : "เกิดข้อผิดพลาด");
    } finally {
      setIssuingKey(false);
    }
  };

  const onRevokeKey = async (id: number) => {
    if (!confirm("ยืนยันการยกเลิกคีย์นี้? ร้านที่ใช้คีย์นี้จะส่งข้อมูลไป Core ไม่ได้")) return;
    setError("");
    try {
      const res = await fetch(`/api/bridge/credentials/${id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "ยกเลิกคีย์ไม่สำเร็จ");
      await loadData();
    } catch (error: unknown) {
      setError(error instanceof Error ? error.message : "เกิดข้อผิดพลาด");
    }
  };

  const onRevokeLink = async (module: string, shopCode: string) => {
    if (!confirm("ยืนยันการยกเลิกลิงก์นี้?")) return;
    setRevoking(`${module}:${shopCode}`);
    setError("");
    try {
      const res = await fetch("/api/bridge/link/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ module, shop_code: shopCode }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data?.error_code === "LINK_NOT_FOUND") {
          throw new Error("ยกเลิกไปแล้ว");
        }
        throw new Error(data?.error || "ยกเลิกลิงก์ไม่สำเร็จ");
      }
      await loadData();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "เกิดข้อผิดพลาด";
      setError(message);
    } finally {
      setRevoking(null);
    }
  };

  return (
    <main className="p-6 md:p-8 min-h-screen bg-[#f4f6f9]">
      <div className="max-w-6xl mx-auto space-y-8">
        <div className="bg-white rounded-2xl border border-slate-100 p-6 md:p-8 shadow-sm">
          <h1 className="text-2xl font-black text-slate-900 tracking-tight flex items-center gap-3">
            <Link2 className="text-indigo-600" /> จัดการลิงก์โมดูล Core
          </h1>
          <p className="text-slate-500 text-sm mt-2">
            ดูรายการเชื่อมต่อ core-link ระหว่าง Core กับโมดูล และจัดการการเชื่อมต่อ
          </p>
        </div>

        {error && (
          <div className="bg-rose-50 border border-rose-200 text-rose-700 text-sm font-bold px-4 py-3 rounded-xl">
            {error}
          </div>
        )}

        {newCode && (
          <div className="bg-green-50 border border-green-200 rounded-2xl p-6 md:p-8 shadow-sm">
            <h3 className="text-lg font-black text-green-900 mb-4">รหัสลิงก์ใหม่</h3>
            <div className="bg-white rounded-lg p-4 font-mono text-center text-2xl font-bold text-indigo-600 mb-4 border-2 border-indigo-200">
              {newCode.code}
            </div>
            <div className="text-sm text-green-700 mb-4">
              รหัสนี้จะหมดอายุ{" "}
              {new Date(newCode.expiresAt).toLocaleDateString("th-TH", {
                month: "short",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </div>
            <div className="flex gap-2">
              <button
                onClick={onCopyCode}
                className="flex-1 h-10 px-4 rounded-lg bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 flex items-center justify-center gap-2"
              >
                <Copy size={14} /> {copied ? "คัดลอกแล้ว" : "คัดลอก"}
              </button>
              <button
                onClick={() => {
                  setNewCode(null);
                  setShowCreateCode(false);
                }}
                className="flex-1 h-10 px-4 rounded-lg border border-slate-300 text-slate-700 text-sm font-bold hover:bg-slate-50"
              >
                ปิด
              </button>
            </div>
          </div>
        )}

        {showCreateCode && !newCode && (
          <div className="bg-white rounded-2xl border border-slate-100 p-6 md:p-8 shadow-sm">
            <h3 className="text-lg font-black text-slate-900 mb-4">สร้างรหัสลิงก์ใหม่</h3>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-bold text-slate-700 mb-2">เลือกโมดูล</label>
                <select
                  value={selectedModule}
                  onChange={(e) => setSelectedModule(e.target.value)}
                  disabled={creatingCode}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-bold disabled:opacity-50"
                >
                  {MODULES.map((mod) => (
                    <option key={mod} value={mod}>
                      {mod.charAt(0).toUpperCase() + mod.slice(1)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={onCreateCode}
                  disabled={creatingCode}
                  className="flex-1 h-10 px-4 rounded-lg bg-indigo-600 text-white text-sm font-bold disabled:opacity-50 hover:bg-indigo-700"
                >
                  {creatingCode ? "กำลังสร้าง..." : "สร้างรหัส"}
                </button>
                <button
                  onClick={() => {
                    setShowCreateCode(false);
                    setError("");
                  }}
                  disabled={creatingCode}
                  className="flex-1 h-10 px-4 rounded-lg border border-slate-300 text-slate-700 text-sm font-bold disabled:opacity-50 hover:bg-slate-50"
                >
                  ยกเลิก
                </button>
              </div>
            </div>
          </div>
        )}

        {loading ? (
          <div className="bg-white rounded-2xl border border-slate-100 p-6 text-sm font-bold text-slate-500">
            กำลังโหลด...
          </div>
        ) : (
          <div className="space-y-6">
            {!showCreateCode && !newCode && (
              <button
                onClick={() => setShowCreateCode(true)}
                className="w-full h-11 px-4 rounded-lg bg-indigo-600 text-white text-sm font-bold flex items-center justify-center gap-2 hover:bg-indigo-700"
              >
                <Plus size={16} /> สร้างรหัสลิงก์ใหม่
              </button>
            )}

            <div className="bg-white rounded-2xl border border-slate-100 p-6 md:p-8 shadow-sm">
              <h2 className="text-sm font-black uppercase tracking-widest text-slate-500 mb-4">
                โมดูลที่เชื่อมต่อแล้ว
              </h2>
              {linkedShops.length === 0 ? (
                <p className="text-slate-500 text-sm">ไม่มีโมดูลที่เชื่อมต่อ</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200">
                        <th className="text-left font-bold text-slate-600 py-3 px-3">โมดูล</th>
                        <th className="text-left font-bold text-slate-600 py-3 px-3">Shop Code</th>
                        <th className="text-left font-bold text-slate-600 py-3 px-3">ชื่อ Shop</th>
                        <th className="text-left font-bold text-slate-600 py-3 px-3">Company ID</th>
                        <th className="text-left font-bold text-slate-600 py-3 px-3">ชื่อ Company</th>
                        <th className="text-left font-bold text-slate-600 py-3 px-3">สถานะ</th>
                        <th className="text-left font-bold text-slate-600 py-3 px-3">เชื่อมต่อเมื่อ</th>
                        <th className="text-left font-bold text-slate-600 py-3 px-3">การกระทำ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {linkedShops.map((shop) => (
                        <tr
                          key={`${shop.module}:${shop.shop_code}`}
                          className="border-b border-slate-100 hover:bg-slate-50"
                        >
                          <td className="py-3 px-3 font-mono text-slate-800 text-xs uppercase">{shop.module}</td>
                          <td className="py-3 px-3 font-mono text-slate-800">{shop.shop_code}</td>
                          <td className="py-3 px-3 text-slate-700">{shop.shop_name}</td>
                          <td className="py-3 px-3 font-mono text-slate-700 text-xs">{shop.company_id}</td>
                          <td className="py-3 px-3 text-slate-700">{shop.company_name}</td>
                          <td className="py-3 px-3">
                            <span
                              className={`text-xs font-bold px-2 py-1 rounded ${shop.status === "active"
                                ? "bg-green-100 text-green-700"
                                : "bg-slate-100 text-slate-700"
                                }`}
                            >
                              {shop.status === "active" ? "ใช้งาน" : "ไม่ใช้งาน"}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-slate-500 text-xs whitespace-nowrap">
                            {new Date(shop.linked_at).toLocaleDateString("th-TH", {
                              year: "2-digit",
                              month: "short",
                              day: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </td>
                          <td className="py-3 px-3">
                            <button
                              onClick={() => onRevokeLink(shop.module, shop.shop_code)}
                              disabled={revoking === `${shop.module}:${shop.shop_code}`}
                              className="text-rose-600 hover:text-rose-700 font-bold text-sm disabled:opacity-50 flex items-center gap-1"
                            >
                              <Trash2 size={14} /> ยกเลิก
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-100 p-6 md:p-8 shadow-sm">
              <h2 className="text-sm font-black uppercase tracking-widest text-slate-500 mb-2">
                คีย์เชื่อมต่อต่อบริษัท (Bridge keys)
              </h2>
              <p className="text-slate-500 text-sm mb-4">
                ออกคีย์ให้บริษัทเดียว ร้านกรอกคีย์นี้ในหน้า UI ของโปรแกรมตัวเอง
                คีย์จะแสดงเพียงครั้งเดียว และยกเลิกได้เฉพาะบริษัทของคีย์นั้น
              </p>
              <div className="flex flex-col sm:flex-row gap-2 mb-4">
                <input
                  value={keyLabel}
                  onChange={(e) => setKeyLabel(e.target.value)}
                  placeholder="ชื่อเรียกคีย์ (ไม่บังคับ)"
                  disabled={issuingKey}
                  className="flex-1 px-3 py-2 border border-slate-300 rounded-lg text-sm disabled:opacity-50"
                />
                <button
                  onClick={onIssueKey}
                  disabled={issuingKey}
                  className="h-10 px-4 rounded-lg bg-indigo-600 text-white text-sm font-bold disabled:opacity-50 hover:bg-indigo-700"
                >
                  {issuingKey ? "กำลังสร้าง..." : "ออกคีย์ใหม่"}
                </button>
              </div>
              {newKey && (
                <div className="mb-4 rounded-lg border border-green-200 bg-green-50 p-4">
                  <p className="text-sm font-bold text-green-900 mb-2">คีย์ใหม่ (แสดงครั้งเดียว)</p>
                  <div className="font-mono text-sm break-all bg-white border border-green-200 rounded p-3">{newKey}</div>
                  <button
                    onClick={() => { navigator.clipboard.writeText(newKey); }}
                    className="mt-2 text-xs font-bold text-green-800 hover:underline"
                  >
                    คัดลอกคีย์
                  </button>
                </div>
              )}
              {bridgeKeys.length === 0 ? (
                <p className="text-slate-500 text-sm">ยังไม่มีคีย์ของบริษัทนี้</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200">
                        <th className="text-left font-bold text-slate-600 py-2 px-3">ชื่อ</th>
                        <th className="text-left font-bold text-slate-600 py-2 px-3">สร้างเมื่อ</th>
                        <th className="text-left font-bold text-slate-600 py-2 px-3">สถานะ</th>
                        <th className="text-left font-bold text-slate-600 py-2 px-3">การกระทำ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bridgeKeys.map((key) => (
                        <tr key={key.id} className="border-b border-slate-100">
                          <td className="py-2 px-3 text-slate-700">{key.label || "-"}</td>
                          <td className="py-2 px-3 text-slate-500 text-xs whitespace-nowrap">
                            {new Date(key.created_at).toLocaleDateString("th-TH", { year: "2-digit", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                          </td>
                          <td className="py-2 px-3">
                            <span className={`text-xs font-bold px-2 py-1 rounded ${key.revoked_at ? "bg-slate-100 text-slate-700" : "bg-green-100 text-green-700"}`}>
                              {key.revoked_at ? "ยกเลิกแล้ว" : "ใช้งาน"}
                            </span>
                          </td>
                          <td className="py-2 px-3">
                            {!key.revoked_at && (
                              <button
                                onClick={() => onRevokeKey(key.id)}
                                className="text-rose-600 hover:text-rose-700 font-bold text-sm"
                              >
                                ยกเลิก
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
