import Link from "next/link";
import { auth, getUserCompanyId } from "@/lib/auth";
import { isAdmin } from "@/lib/permissions";
import { ensureCustomFieldsSchema, listCustomFields } from "@/lib/custom-fields";
import type { CustomFieldDef } from "@/lib/custom-fields.shared";
import CustomFormsBuilder from "./CustomFormsBuilder";

export const dynamic = "force-dynamic";

export default async function CustomFormsPage() {
  const session = await auth();
  if (!session?.user?.id) {
    return (
      <main className="p-6 md:p-10 min-h-screen bg-[#fdfaff]">
        <Notice title="กรุณาเข้าสู่ระบบ" body="หน้านี้ต้องเข้าสู่ระบบก่อน" href="/login" linkLabel="ไปหน้าเข้าสู่ระบบ" />
      </main>
    );
  }
  if (!(await isAdmin(session.user.id))) {
    return (
      <main className="p-6 md:p-10 min-h-screen bg-[#fdfaff]">
        <Notice title="ไม่มีสิทธิ์เข้าถึง" body="หน้านี้สงวนสำหรับผู้ดูแลระบบ (Admin) เท่านั้น" href="/" linkLabel="กลับหน้าหลัก" />
      </main>
    );
  }

  if (!(await ensureCustomFieldsSchema())) {
    return (
      <main className="p-6 md:p-10 min-h-screen bg-[#fdfaff]">
        <div className="max-w-3xl mx-auto space-y-6">
          <h1 className="text-3xl font-black text-slate-900">ปรับแต่งฟอร์ม / รายงาน (Custom Forms)</h1>
          <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-3xl p-8 space-y-3">
            <p className="font-black">ยังไม่มีตาราง custom_field_defs ในฐานข้อมูล</p>
            <p className="text-sm">ให้ผู้ดูแลระบบ apply migration ก่อน:</p>
            <code className="block bg-white/70 rounded-xl px-4 py-3 text-xs font-mono">
              psql &quot;$DATABASE_URL&quot; -f migrations/mbs_core_custom_field_defs.sql
            </code>
          </div>
        </div>
      </main>
    );
  }

  const companyId = await getUserCompanyId(session.user.id);
  const fields: CustomFieldDef[] = await listCustomFields(companyId);

  return (
    <main className="p-6 md:p-10 min-h-screen bg-[#fdfaff]">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="space-y-2">
          <h1 className="text-3xl font-black text-slate-900">ปรับแต่งฟอร์ม / รายงาน (Custom Forms)</h1>
          <p className="text-sm text-slate-500">
            สร้างฟิลด์เพิ่มเติมต่อโมดูล (ข้อมูลของบริษัทนี้เท่านั้น) แล้วนำไปใช้ในฟอร์มของโมดูลนั้น
          </p>
        </div>
        <CustomFormsBuilder initialFields={fields} />
      </div>
    </main>
  );
}

function Notice({ title, body, href, linkLabel }: { title: string; body: string; href: string; linkLabel: string }) {
  return (
    <div className="max-w-3xl mx-auto rounded border border-amber-200 bg-amber-50 p-8 text-amber-900 shadow-sm">
      <h1 className="text-xl font-bold">{title}</h1>
      <p className="mt-2 text-sm">{body}</p>
      <Link href={href} className="mt-4 inline-block rounded bg-amber-700 px-4 py-2 text-sm font-semibold text-white">
        {linkLabel}
      </Link>
    </div>
  );
}
