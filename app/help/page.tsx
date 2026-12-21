import Link from "next/link";

export const metadata = { title: "ช่วยเหลือและสนับสนุน" };

/**
 * Help & support for merchants. Contact channels come from env so the owner
 * can change them without a code change; placeholders are shown until set.
 */
export default function HelpPage() {
  const email = process.env.SUPPORT_EMAIL || "";
  const lineUrl = process.env.SUPPORT_LINE_URL || "";
  const phone = process.env.SUPPORT_PHONE || "";

  return (
    <main className="min-h-screen bg-neutral-50 px-4 py-10 sm:px-6">
      <article className="mx-auto max-w-2xl rounded-2xl border bg-white p-6 shadow-sm sm:p-8">
        <h1 className="text-2xl font-bold text-neutral-900">ช่วยเหลือและสนับสนุน</h1>
        <p className="mt-1 text-sm text-neutral-600">
          ถ้าใช้งานติดขัด ข้อมูลไม่ตรง หรือต้องการความช่วยเหลือเพิ่มเติม ติดต่อทีมงานได้ตามช่องทางด้านล่าง
        </p>

        <section className="mt-6 space-y-2">
          <h2 className="text-base font-semibold text-neutral-900">ช่องทางติดต่อ</h2>
          {email ? (
            <p className="text-sm text-neutral-700">อีเมล: <a className="underline" href={`mailto:${email}`}>{email}</a></p>
          ) : (
            <p className="text-sm text-neutral-500">อีเมล: <a className="underline" href="mailto:grids@microtronic.biz">grids@microtronic.biz</a></p>
          )}
          {lineUrl ? (
            <p className="text-sm text-neutral-700">LINE: <a className="underline" href={lineUrl}>เปิดแชทกับทีมงาน</a></p>
          ) : null}
          {phone ? (
            <p className="text-sm text-neutral-700">โทร: <a className="underline" href={`tel:${phone}`}>{phone}</a></p>
          ) : null}
        </section>

        <section className="mt-6 space-y-2">
          <h2 className="text-base font-semibold text-neutral-900">คำถามที่พบบ่อย</h2>
          <details className="rounded-lg border p-3 text-sm">
            <summary className="cursor-pointer font-medium">ร้านใช้งานได้โดยไม่เชื่อม Core ไหม?</summary>
            <p className="mt-2 text-neutral-600">ได้ ร้านที่ไม่ได้เป็นลูกข่ายใช้งาน standalone ได้ปกติ การเชื่อม Core เป็นทางเลือกสำหรับร้านในเครือ</p>
          </details>
          <details className="rounded-lg border p-3 text-sm">
            <summary className="cursor-pointer font-medium">license หมดอายุจะเกิดอะไรขึ้น?</summary>
            <p className="mt-2 text-neutral-600">ระบบเข้าสู่โหมดอ่านอย่างเดียว ดูข้อมูลได้ แต่บันทึก/แก้ไข/ชำระใหม่ไม่ได้ จนกว่าจะต่ออายุ</p>
          </details>
          <details className="rounded-lg border p-3 text-sm">
            <summary className="cursor-pointer font-medium">ทำไมยอดไม่ขึ้นที่ Core?</summary>
            <p className="mt-2 text-neutral-600">ร้านอาจยังไม่ได้เชื่อม Core หรือยังไม่ได้ใส่คีย์ของร้าน ตรวจที่หน้าตั้งค่า → เชื่อมต่อ Core และดูสถานะค้างส่งในหน้ารายการเอกสาร</p>
          </details>
        </section>

        <section className="mt-6 space-y-1 text-sm">
          <h2 className="text-base font-semibold text-neutral-900">เอกสารที่เกี่ยวข้อง</h2>
          <p><Link className="underline" href="/terms">ข้อกำหนดการให้บริการ</Link></p>
          <p><Link className="underline" href="/privacy">นโยบายความเป็นส่วนตัว</Link></p>
          <p><Link className="underline" href="/legal">ข้อมูลทางกฎหมาย</Link></p>
        </section>
      </article>
    </main>
  );
}
