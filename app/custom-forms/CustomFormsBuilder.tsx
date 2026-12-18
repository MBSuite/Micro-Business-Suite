"use client";

import { useMemo, useState } from "react";
import { Plus, Pencil, Trash2, Eye, EyeOff, Save, X, Layers, Eye as PreviewIcon } from "lucide-react";
import { useToast } from "@/components/ToastProvider";
import {
  CUSTOM_FIELD_MODULES,
  CUSTOM_FIELD_TYPES,
  type CustomFieldDef,
  type CustomFieldType,
} from "@/lib/custom-fields.shared";

const MODULE_LABELS: Record<string, string> = {
  contact: "คู่ค้า (Contact)",
  product: "สินค้า (Product)",
  invoice: "ใบแจ้งหนี้ (Invoice)",
  quotation: "ใบเสนอราคา (Quotation)",
  expense: "ค่าใช้จ่าย (Expense)",
  journal: "รายการบัญชี (Journal)",
};

const TYPE_LABELS: Record<CustomFieldType, string> = {
  text: "ข้อความสั้น",
  textarea: "ข้อความยาว",
  number: "ตัวเลข",
  date: "วันที่",
  select: "ตัวเลือก (dropdown)",
  checkbox: "ติ๊กถูก",
};

interface Draft {
  field_key: string;
  label: string;
  field_type: CustomFieldType;
  options: string;
  required: boolean;
  sort_order: number;
}

const EMPTY_DRAFT: Draft = {
  field_key: "",
  label: "",
  field_type: "text",
  options: "",
  required: false,
  sort_order: 0,
};

export default function CustomFormsBuilder({ initialFields }: { initialFields: CustomFieldDef[] }) {
  const { showToast } = useToast();
  const [fields, setFields] = useState<CustomFieldDef[]>(initialFields);
  const [module, setModule] = useState<string>(CUSTOM_FIELD_MODULES[0]);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const moduleFields = useMemo(
    () => fields.filter((f) => f.module === module).sort((a, b) => a.sort_order - b.sort_order || a.id - b.id),
    [fields, module]
  );

  const resetDraft = () => {
    setDraft(EMPTY_DRAFT);
    setEditingId(null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const payload = {
        module,
        field_key: draft.field_key.trim(),
        label: draft.label.trim(),
        field_type: draft.field_type,
        options: draft.field_type === "select" ? draft.options : null,
        required: draft.required,
        sort_order: Number(draft.sort_order) || 0,
      };
      const url = editingId ? `/api/custom-fields/${editingId}` : "/api/custom-fields";
      const res = await fetch(url, {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "บันทึกไม่สำเร็จ");

      if (editingId) {
        setFields((prev) => prev.map((f) => (f.id === json.field.id ? json.field : f)));
        showToast("แก้ไขฟิลด์เรียบร้อยแล้ว", "success");
      } else {
        setFields((prev) => [...prev, json.field]);
        showToast("สร้างฟิลด์ใหม่เรียบร้อยแล้ว", "success");
      }
      resetDraft();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "บันทึกไม่สำเร็จ", "error");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (field: CustomFieldDef) => {
    if (!window.confirm(`ลบฟิลด์ "${field.label}" หรือไม่?`)) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/custom-fields/${field.id}`, { method: "DELETE" });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "ลบไม่สำเร็จ");
      setFields((prev) => prev.filter((f) => f.id !== field.id));
      if (editingId === field.id) resetDraft();
      showToast("ลบฟิลด์เรียบร้อยแล้ว", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "ลบไม่สำเร็จ", "error");
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (field: CustomFieldDef) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/custom-fields/${field.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_active: !field.is_active }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "อัปเดตไม่สำเร็จ");
      setFields((prev) => prev.map((f) => (f.id === field.id ? json.field : f)));
      showToast(field.is_active ? "ปิดใช้งานฟิลด์แล้ว" : "เปิดใช้งานฟิลด์แล้ว", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "อัปเดตไม่สำเร็จ", "error");
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (field: CustomFieldDef) => {
    setEditingId(field.id);
    setDraft({
      field_key: field.field_key,
      label: field.label,
      field_type: field.field_type,
      options: field.options || "",
      required: field.required,
      sort_order: field.sort_order,
    });
  };

  const inputClass =
    "w-full h-11 px-4 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-violet-100 transition-all";
  const activeFields = moduleFields.filter((f) => f.is_active);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
      <div className="lg:col-span-2 space-y-6">
        {/* module tabs */}
        <div role="tablist" aria-label="โมดูล" className="flex flex-wrap gap-2">
          {CUSTOM_FIELD_MODULES.map((m) => (
            <button
              key={m}
              role="tab"
              aria-selected={module === m}
              onClick={() => { setModule(m); resetDraft(); }}
              className={`h-10 px-4 rounded-xl text-sm font-bold border transition-all ${
                module === m
                  ? "bg-violet-600 text-white border-violet-600 shadow-md shadow-violet-100"
                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
              }`}
            >
              {MODULE_LABELS[m] || m}
            </button>
          ))}
        </div>

        {/* list */}
        <div className="bg-white rounded-3xl shadow-sm border border-violet-50 p-6 space-y-3">
          <h2 className="font-black text-slate-800 flex items-center gap-2">
            <Layers size={18} className="text-violet-500" /> ฟิลด์ของ {MODULE_LABELS[module] || module}
          </h2>
          {moduleFields.length === 0 ? (
            <p className="text-sm text-slate-500 py-6 text-center">ยังไม่มีฟิลด์ในโมดูลนี้ — เพิ่มได้จากฟอร์มด้านล่าง</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {moduleFields.map((field) => (
                <li key={field.id} className="py-3 flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-800 truncate">{field.label}</span>
                      {field.required && <span className="text-[10px] font-black text-rose-500 uppercase">required</span>}
                      {!field.is_active && <span className="text-[10px] font-black text-slate-400 uppercase">ปิดใช้งาน</span>}
                    </div>
                    <div className="text-xs text-slate-400 font-mono">
                      {field.field_key} · {TYPE_LABELS[field.field_type] || field.field_type} · ลำดับ {field.sort_order}
                    </div>
                  </div>
                  <button onClick={() => toggleActive(field)} disabled={busy} aria-label={field.is_active ? `ปิดใช้งาน ${field.label}` : `เปิดใช้งาน ${field.label}`}
                    className="p-2 rounded-lg text-slate-400 hover:text-violet-600 hover:bg-violet-50 disabled:opacity-50">
                    {field.is_active ? <Eye size={16} /> : <EyeOff size={16} />}
                  </button>
                  <button onClick={() => startEdit(field)} disabled={busy} aria-label={`แก้ไข ${field.label}`}
                    className="p-2 rounded-lg text-slate-400 hover:text-violet-600 hover:bg-violet-50 disabled:opacity-50">
                    <Pencil size={16} />
                  </button>
                  <button onClick={() => remove(field)} disabled={busy} aria-label={`ลบ ${field.label}`}
                    className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-50">
                    <Trash2 size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* form */}
        <form onSubmit={submit} className="bg-white rounded-3xl shadow-sm border border-violet-50 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-black text-slate-800 flex items-center gap-2">
              <Plus size={18} className="text-violet-500" /> {editingId ? "แก้ไขฟิลด์" : "เพิ่มฟิลด์ใหม่"}
            </h2>
            {editingId && (
              <button type="button" onClick={resetDraft} className="text-xs font-bold text-slate-500 hover:text-slate-800 flex items-center gap-1">
                <X size={14} /> ยกเลิกแก้ไข
              </button>
            )}
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            <div className="space-y-1">
              <label htmlFor="cf-label" className="text-xs font-black text-slate-600 uppercase tracking-wider">ป้ายชื่อ (Label)</label>
              <input id="cf-label" required maxLength={200} value={draft.label}
                onChange={(e) => setDraft({ ...draft, label: e.target.value })} className={inputClass} placeholder="เช่น เลขที่สัญญา" />
            </div>
            <div className="space-y-1">
              <label htmlFor="cf-key" className="text-xs font-black text-slate-600 uppercase tracking-wider">คีย์ (a-z, 0-9, _)</label>
              <input id="cf-key" required pattern="[a-z][a-z0-9_]{1,60}" disabled={editingId !== null}
                value={draft.field_key} onChange={(e) => setDraft({ ...draft, field_key: e.target.value })} className={inputClass} placeholder="contract_no" />
            </div>
            <div className="space-y-1">
              <label htmlFor="cf-type" className="text-xs font-black text-slate-600 uppercase tracking-wider">ชนิดฟิลด์</label>
              <select id="cf-type" value={draft.field_type}
                onChange={(e) => setDraft({ ...draft, field_type: e.target.value as CustomFieldType })} className={inputClass}>
                {CUSTOM_FIELD_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="cf-order" className="text-xs font-black text-slate-600 uppercase tracking-wider">ลำดับ</label>
              <input id="cf-order" type="number" min={0} max={999} value={draft.sort_order}
                onChange={(e) => setDraft({ ...draft, sort_order: Number(e.target.value) })} className={inputClass} />
            </div>
            {draft.field_type === "select" && (
              <div className="space-y-1 md:col-span-2">
                <label htmlFor="cf-options" className="text-xs font-black text-slate-600 uppercase tracking-wider">ตัวเลือก (คั่นด้วย , หรือขึ้นบรรทัดใหม่)</label>
                <textarea id="cf-options" rows={3} value={draft.options} onChange={(e) => setDraft({ ...draft, options: e.target.value })}
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-violet-100" placeholder="ตัวเลือก A, ตัวเลือก B" />
              </div>
            )}
            <label className="flex items-center gap-2 text-sm font-bold text-slate-600 select-none md:col-span-2">
              <input type="checkbox" checked={draft.required} onChange={(e) => setDraft({ ...draft, required: e.target.checked })}
                className="w-4 h-4 rounded border-gray-300 text-violet-600 focus:ring-violet-500" />
              บังคับกรอก (required)
            </label>
          </div>

          <button type="submit" disabled={busy}
            className="h-11 px-6 bg-violet-600 hover:bg-violet-700 text-white font-black rounded-xl shadow-lg shadow-violet-100 transition-all text-sm disabled:opacity-50 flex items-center gap-2">
            <Save size={16} /> {busy ? "กำลังบันทึก..." : editingId ? "บันทึกการแก้ไข" : "สร้างฟิลด์"}
          </button>
        </form>
      </div>

      {/* preview */}
      <div className="space-y-4">
        <div className="bg-white rounded-3xl shadow-sm border border-violet-50 p-6 space-y-4">
          <h2 className="font-black text-slate-800 flex items-center gap-2">
            <PreviewIcon size={18} className="text-violet-500" /> ตัวอย่างฟอร์ม
          </h2>
          {activeFields.length === 0 ? (
            <p className="text-sm text-slate-400 py-6 text-center">เพิ่มฟิลด์เพื่อดูตัวอย่าง</p>
          ) : (
            <div className="space-y-4">
              {activeFields.map((field) => (
                <div key={field.id} className="space-y-1">
                  <label htmlFor={`preview-${field.id}`} className="text-xs font-black text-slate-600 uppercase tracking-wider">
                    {field.label} {field.required && <span className="text-rose-500">*</span>}
                  </label>
                  {field.field_type === "textarea" ? (
                    <textarea id={`preview-${field.id}`} rows={2} className={inputClass} placeholder={field.label} />
                  ) : field.field_type === "select" ? (
                    <select id={`preview-${field.id}`} className={inputClass}>
                      <option value="">-- เลือก --</option>
                      {(field.options || "").split(/[,\n]/).map((o) => o.trim()).filter(Boolean).map((o) => (
                        <option key={o} value={o}>{o}</option>
                      ))}
                    </select>
                  ) : field.field_type === "checkbox" ? (
                    <input id={`preview-${field.id}`} type="checkbox" className="w-4 h-4 rounded border-gray-300 text-violet-600" />
                  ) : (
                    <input id={`preview-${field.id}`} type={field.field_type} className={inputClass} placeholder={field.label} />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="bg-slate-900 text-white rounded-3xl p-6 text-xs leading-relaxed text-slate-300">
          ฟิลด์ที่สร้างที่นี่ใช้กับฟอร์มของโมดูลนั้น (ข้อมูลแยกตามบริษัท) การผูกค่าที่กรอกเข้ากับเอกสารจริงจะทำในรอบถัดไป
        </div>
      </div>
    </div>
  );
}
