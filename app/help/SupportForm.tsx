"use client";

import { useState } from "react";

/** In-app support form: sends to the Core Support Inbox through this shop's key. */
export default function SupportForm() {
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [ticket, setTicket] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (sending) return;
    setSending(true);
    setError(null);
    setTicket(null);
    try {
      const res = await fetch("/api/support/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject, message }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success !== true) {
        setError(data.error || "ส่งคำขอไม่สำเร็จ");
        return;
      }
      setTicket(data.ticket);
      setSubject("");
      setMessage("");
    } catch {
      setError("เชื่อมต่อระบบสนับสนุนไม่ได้");
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="mt-6">
      <h2 className="text-base font-semibold text-neutral-900">ส่งข้อความถึงทีมงาน</h2>
      <p className="mt-1 text-xs text-neutral-500">
        แนบข้อมูลร้านและหน้าที่เกิดปัญหาให้อัตโนมัติ ไม่ต้องคัดลอกเอง
      </p>
      {ticket ? (
        <div className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900" role="status">
          ส่งข้อความแล้ว · เลขที่คำขอ <span className="font-mono font-bold">{ticket}</span> · เราจะตอบกลับทางอีเมลที่ร้านให้ไว้
        </div>
      ) : (
        <form onSubmit={submit} className="mt-2 space-y-2">
          <input
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="หัวข้อ (เช่น ขายแล้วยอดไม่ขึ้น Core)"
            aria-label="หัวข้อ"
            maxLength={255}
            disabled={sending}
            className="w-full rounded-lg border px-3 py-2 text-sm disabled:opacity-50"
          />
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="อธิบายสิ่งที่เกิดขึ้น หน้าไหน และผลที่คาดหวัง"
            aria-label="รายละเอียดปัญหา"
            required
            rows={4}
            maxLength={5000}
            disabled={sending}
            className="w-full rounded-lg border px-3 py-2 text-sm disabled:opacity-50"
          />
          {error && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="alert">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={sending || !message.trim()}
            className="min-h-11 rounded-lg bg-[#345b52] px-4 text-sm font-semibold text-white disabled:opacity-50"
          >
            {sending ? "กำลังส่ง..." : "ส่งข้อความ"}
          </button>
        </form>
      )}
    </section>
  );
}
