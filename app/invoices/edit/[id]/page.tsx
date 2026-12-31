import { notFound } from "next/navigation";
import { query } from "@/lib/db";
import { auth, getUserCompanyId } from "@/lib/auth";
import InvoiceEditLoader from "./InvoiceEditLoader";

export const dynamic = "force-dynamic";

/** The loader fetches in the browser: the shell is static and appears at once,
 * while the invoice data may be slow on a cold serverless function.
 * Server-side ownership guard prevents cross-company disclosure (404). */
export default async function EditInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await auth();
    if (!session?.user?.id) return notFound();
    const companyId = await getUserCompanyId(session.user.id);
    if (!companyId) return notFound();
    const inv = await query("SELECT id FROM invoices WHERE id = $1 AND company_id = $2 LIMIT 1", [id, companyId]);
    if (!inv.rows?.length) return notFound();
  } catch {
    return notFound();
  }
  return <InvoiceEditLoader id={id} />;
}
