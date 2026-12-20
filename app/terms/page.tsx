import { LegalDocument } from "@/components/legal-document";
import { LEGAL_UPDATED_AT, TERMS_SECTIONS } from "@/lib/legal-content";

export const metadata = { title: "ข้อกำหนดการให้บริการ" };

export default function TermsPage() {
  return (
    <LegalDocument
      title="ข้อกำหนดการให้บริการ"
      updatedAt={LEGAL_UPDATED_AT}
      sections={TERMS_SECTIONS}
    />
  );
}
