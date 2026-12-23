/* eslint-disable @typescript-eslint/no-explicit-any, react-hooks/set-state-in-effect */
import { query } from "@/lib/db";
import SettingsClient from "@/components/SettingsClient";
import TwoFactorSettings from "@/components/TwoFactorSettings";
import { auth, getUserCompanyId, CompanyMappingError } from "@/lib/auth";
import { isAdmin } from "@/lib/permissions";
import Link from "next/link";

export const dynamic = 'force-dynamic';

type SettingsAccess =
  | { ok: true; company: any }
  | { ok: false; reason: "unauthenticated" | "forbidden" | "no_company" };

async function getCompanyData(): Promise<SettingsAccess> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, reason: "unauthenticated" };
  if (!(await isAdmin(session.user.id))) return { ok: false, reason: "forbidden" };
  let companyId: number;
  try {
    companyId = await getUserCompanyId(session.user.id);
  } catch (error) {
    if (error instanceof CompanyMappingError) return { ok: false, reason: "no_company" };
    throw error;
  }
  const res = await query(
    `SELECT id, name, tax_id, phone, email, address, bank_name,
            bank_account_name, bank_account_number, bank_branch,
            vat_rate, withholding_tax_rate, is_vat_registered, currency,
            invoice_prefix, quotation_prefix, receipt_prefix, journal_prefix,
            invoice_footer, quotation_footer, receipt_footer,
            rd_client_id, rd_base_url, rd_enabled, google_drive_enabled,
            google_drive_account_email,
            (rd_client_secret IS NOT NULL AND rd_client_secret <> '') AS has_rd_client_secret,
            (rd_api_key IS NOT NULL AND rd_api_key <> '') AS has_rd_api_key
     FROM company_settings WHERE company_id = $1 LIMIT 1`,
    [companyId]
  );
  return { ok: true, company: res.rows[0] ?? null };
}

export default async function SettingsPage() {
  const access = await getCompanyData();
  if (!access.ok) {
    const isNoCompany = access.reason === "no_company";
    return (
      <main className="min-h-screen bg-[#f4f6f9] p-6 md:p-8">
        <div className="mx-auto max-w-3xl rounded border border-amber-200 bg-amber-50 p-8 text-amber-900 shadow-sm">
          <h1 className="text-xl font-bold">
            {isNoCompany ? "บัญชีนี้ยังไม่ผูกกับบริษัท" : "ไม่มีสิทธิ์เข้าถึงหน้าตั้งค่า"}
          </h1>
          <p className="mt-2 text-sm">
            {isNoCompany
              ? "ระบบล็อกอินสำเร็จแล้ว แต่ไม่พบบริษัท (company) ที่ผูกกับบัญชีนี้ จึงเปิดหน้าตั้งค่าไม่ได้ กรุณาติดต่อผู้ดูแลระบบให้ตรวจสอบการผูกบริษัทของบัญชี"
              : "หน้านี้สงวนสำหรับผู้ดูแลระบบ (Admin) เท่านั้น"}
          </p>
          <Link
            href={access.reason === "unauthenticated" ? "/login" : isNoCompany ? "/help" : "/"}
            className="mt-4 inline-block rounded bg-amber-700 px-4 py-2 text-sm font-semibold text-white"
          >
            {access.reason === "unauthenticated" ? "ไปหน้าเข้าสู่ระบบ" : isNoCompany ? "ไปหน้าช่วยเหลือ" : "กลับหน้าหลัก"}
          </Link>
        </div>
      </main>
    );
  }
  const company = access.company;

  return (
    <main className="p-6 md:p-8 min-h-screen bg-[#f4f6f9]">
      <div className="max-w-7xl mx-auto">
        
        {/* Content Header */}
        <div className="mb-8 flex flex-col md:flex-row md:items-center justify-between gap-4">
           <div>
              <h1 className="text-2xl font-bold text-gray-800 uppercase tracking-tight">ตั้งค่าระบบ (Settings)</h1>
              <p className="text-sm text-gray-500 mt-1">จัดการข้อมูลพื้นฐานและความปลอดภัยขององค์กร</p>
           </div>
           <div className="bg-white px-4 py-2 rounded shadow-sm border border-gray-200 text-xs font-bold text-gray-500 flex items-center gap-4">
              <span className="text-blue-600">Enterprise Edition</span>
              <span>v1.0.4</span>
           </div>
        </div>

        <SettingsClient initialData={company} />
        <TwoFactorSettings />

        <div className="mt-8 rounded-xl border bg-white p-5">
          <h2 className="text-sm font-bold text-gray-800">ค่าบริการและใบเสร็จ</h2>
          <p className="mt-1 text-xs text-gray-500">
            ดูสถานะค่าบริการรายเดือนของสาขา ชำระเงิน หรือจัดการบัตรผ่าน Stripe
          </p>
          <Link
            href="/billing"
            className="mt-3 inline-block rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
          >
            ไปที่หน้าค่าบริการ
          </Link>
        </div>

        <div className="text-center text-gray-400 text-xs font-medium pb-8 border-t border-gray-200 pt-6 mt-12">
           Powered by Microtronic © 2026 Microtronic Co., Ltd.
        </div>
      </div>
    </main>
  );
}
