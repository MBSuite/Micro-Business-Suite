import { LegalDocument } from "@/components/legal-document";
import { LEGAL_UPDATED_AT, PRIVACY_SECTIONS } from "@/lib/legal-content";

export const metadata = { title: "นโยบายความเป็นส่วนตัว" };

export default function PrivacyPage() {
  return (
    <LegalDocument
      title="นโยบายความเป็นส่วนตัว"
      updatedAt={LEGAL_UPDATED_AT}
      sections={PRIVACY_SECTIONS}
    />
  );
}
