"use client";

import { useState } from "react";
import { useToast } from "@/components/ToastProvider";

export interface CompanyProfile {
  name: string;
  tax_id: string;
  address: string;
  phone: string;
  email: string;
  logo_url: string;
}

const FIELDS: { key: keyof CompanyProfile; label: string; type: "text" | "email" | "textarea"; placeholder: string }[] = [
  { key: "tax_id", label: "เลขที่ภาษี / Tax ID", type: "text", placeholder: "010553XXXXXXXX" },
  { key: "name", label: "ชื่อบริษัท", type: "text", placeholder: "Micro-Business-Suite Co., Ltd." },
  { key: "address", label: "ที่อยู่", type: "textarea", placeholder: "99/99 ถนนสุขุมวิท กรุงเทพฯ 10110" },
  { key: "phone", label: "เบอร์ติดต่อ", type: "text", placeholder: "02-XXX-XXXX" },
  { key: "email", label: "อีเมล", type: "email", placeholder: "contact@company.co.th" },
  { key: "logo_url", label: "โลโก้ (URL)", type: "text", placeholder: "https://..." },
];

export default function CompanyForm({ initial }: { initial: CompanyProfile }) {
  const { showToast } = useToast();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<CompanyProfile>(initial);

  const update = (key: keyof CompanyProfile, value: string) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaving(true);
    try {
      const body = new FormData();
      for (const field of FIELDS) body.append(field.key, form[field.key] || "");
      const res = await fetch("/api/company/update", { method: "POST", body });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) {
        showToast("บันทึกข้อมูลบริษัทเรียบร้อยแล้ว", "success");
      } else {
        showToast(json?.error || "บันทึกข้อมูลบริษัทไม่สำเร็จ", "error");
      }
    } catch {
      showToast("การเชื่อมต่อล้มเหลว กรุณาลองใหม่", "error");
    } finally {
      setSaving(false);
    }
  };

  const inputClass =
    "w-full h-12 px-4 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-violet-100 transition-all";

  return (
    <form onSubmit={handleSubmit} className="bg-white rounded-3xl shadow-sm border border-violet-50 p-8 space-y-6">
      <div className="grid md:grid-cols-2 gap-6">
        {FIELDS.slice(0, 2).map((field) => (
          <div key={field.key} className="space-y-2">
            <label htmlFor={field.key} className="text-xs font-black text-slate-600 uppercase tracking-wider">
              {field.label}
            </label>
            <input
              id={field.key}
              name={field.key}
              type={field.type}
              value={form[field.key]}
              onChange={(e) => update(field.key, e.target.value)}
              placeholder={field.placeholder}
              className={inputClass}
            />
          </div>
        ))}
      </div>

      <div className="space-y-2">
        <label htmlFor="address" className="text-xs font-black text-slate-600 uppercase tracking-wider">
          ที่อยู่
        </label>
        <textarea
          id="address"
          name="address"
          rows={3}
          value={form.address}
          onChange={(e) => update("address", e.target.value)}
          placeholder="99/99 ถนนสุขุมวิท กรุงเทพฯ 10110"
          className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-violet-100 transition-all resize-none"
        />
      </div>

      <div className="grid md:grid-cols-3 gap-6">
        {FIELDS.slice(3).map((field) => (
          <div key={field.key} className="space-y-2">
            <label htmlFor={field.key} className="text-xs font-black text-slate-600 uppercase tracking-wider">
              {field.label}
            </label>
            <input
              id={field.key}
              name={field.key}
              type={field.type}
              value={form[field.key]}
              onChange={(e) => update(field.key, e.target.value)}
              placeholder={field.placeholder}
              className={inputClass}
            />
          </div>
        ))}
      </div>

      <div className="flex items-center gap-4 pt-4">
        <button
          type="submit"
          disabled={saving}
          className="h-12 px-8 bg-violet-600 hover:bg-violet-700 text-white font-black rounded-xl shadow-lg shadow-violet-100 transition-all text-sm disabled:opacity-50"
        >
          {saving ? "กำลังบันทึก..." : "บันทึกข้อมูลบริษัท"}
        </button>
        <span className="text-[10px] font-black text-violet-400 uppercase tracking-widest">ใช้ในหัวเอกสารทุกประเภท</span>
      </div>
    </form>
  );
}
