/* eslint-disable @typescript-eslint/no-explicit-any, react-hooks/set-state-in-effect */
import { query } from "@/lib/db";
import { auth, getUserCompanyId } from "@/lib/auth";
import { notFound } from "next/navigation";
import EditQuotationClient from "./EditQuotationClient";
import { resolveTaxProfile, type CompanyTaxSettingsInput, type ResolvedTaxProfile } from "@/lib/tax";

export const dynamic = 'force-dynamic';

async function getQuotation(id: string) {
  try {
    const session = await auth();
    const companyId = session?.user?.id ? await getUserCompanyId(session.user.id) : null;
    // Fetch quotation with customer
    const qRes = await query(`
      SELECT q.*, c.name as customer_name 
      FROM quotations q 
      LEFT JOIN contacts c ON q.contact_id = c.id 
      WHERE q.id = $1 AND q.company_id = $2
    `, [id, companyId]);
    
    if (qRes.rows.length === 0) return null;
    
    const quotation = qRes.rows[0];
    
    // Fetch quotation items
    const itemsRes = await query(`
      SELECT * FROM quotation_items 
      WHERE quotation_id = $1 
      ORDER BY id ASC
    `, [id]);
    
    // Add items to quotation object
    quotation.items = itemsRes.rows;
    
    return quotation;
  } catch (e) {
    return null;
  }
}

async function getTaxProfile(): Promise<ResolvedTaxProfile> {
  const session = await auth();
  const companyId = session?.user?.id ? await getUserCompanyId(session.user.id) : null;
  if (!companyId) return resolveTaxProfile(null);

  const res = await query(`
    SELECT vat_rate, withholding_tax_rate, is_vat_registered, currency
    FROM company_settings
    WHERE company_id = $1
    LIMIT 1
  `, [companyId]);
  return resolveTaxProfile((res.rows[0] ?? null) as CompanyTaxSettingsInput | null);
}

export default async function EditQuotationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const quotation = await getQuotation(id);

  if (!quotation) {
    notFound();
  }

  const taxProfile = await getTaxProfile();
  return <EditQuotationClient quotation={quotation} taxProfile={taxProfile} />;
}
