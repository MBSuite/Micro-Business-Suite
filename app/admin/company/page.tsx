import { getCompanySettings } from "@/lib/settings";
import CompanyForm, { type CompanyProfile } from "./CompanyForm";

export default async function CompanyProfilePage() {
  const { data } = await getCompanySettings();
  const settings = (data || {}) as Partial<CompanyProfile> & { company_name?: string };

  const initial: CompanyProfile = {
    name: settings.name || settings.company_name || "",
    tax_id: settings.tax_id || "",
    address: settings.address || "",
    phone: settings.phone || "",
    email: settings.email || "",
    logo_url: settings.logo_url || "",
  };

  return (
    <main className="p-6 md:p-10 min-h-screen bg-[#fdfaff]">
      <div className="max-w-3xl mx-auto space-y-8">
        <div className="space-y-2">
          <h1 className="text-3xl font-black text-slate-900 tracking-tight">ข้อมูลบริษัท (หัวเอกสาร)</h1>
          <p className="text-sm text-slate-500">ใช้สำหรับหัวเอกสารใบเสนอราคา ใบแจ้งหนี้ ใบเสร็จ และเอกสารภาษี</p>
        </div>

        <CompanyForm initial={initial} />
      </div>
    </main>
  );
}
