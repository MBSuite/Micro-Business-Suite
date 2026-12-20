import { LegalDocument } from "@/components/legal-document";
import { COMPANY_INFO, LEGAL_UPDATED_AT, type LegalSection } from "@/lib/legal-content";

export const metadata = { title: "ข้อมูลทางกฎหมาย" };

const sections: LegalSection[] = [
  {
    heading: "ผู้ให้บริการ",
    body: [
      `${COMPANY_INFO.name} · เลขทะเบียน/เลขผู้เสียภาษี ${COMPANY_INFO.taxId}`,
      `ที่อยู่ ${COMPANY_INFO.address}`,
      `ติดต่อ ${COMPANY_INFO.email} · ${COMPANY_INFO.phone} · ${COMPANY_INFO.website}`,
    ],
  },
  {
    heading: "เอกสารที่เกี่ยวข้อง",
    body: ["ข้อกำหนดการให้บริการ: /terms · นโยบายความเป็นส่วนตัว: /privacy"],
  },
  {
    heading: "สิทธิ์การใช้งาน",
    body: [
      "ผู้ใช้ได้รับสิทธิ์แบบไม่ผูกขาด โอนไม่ได้ และจำกัดตามแพ็กเกจ เพื่อใช้งานซอฟต์แวร์เพื่อธุรกิจของร้านตนเอง",
      "หนึ่งร้าน = หนึ่ง tenant · หลายสาขาได้ตามจำนวน license · ห้ามคัดลอก ขายต่อ หรือแก้ซอร์สโค้ดโดยไม่ได้รับอนุญาต",
    ],
  },
];

export default function LegalPage() {
  return (
    <LegalDocument
      title="ข้อมูลทางกฎหมาย"
      updatedAt={LEGAL_UPDATED_AT}
      sections={sections}
    />
  );
}
