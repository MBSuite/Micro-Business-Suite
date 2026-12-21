import InvoiceEditLoader from "./InvoiceEditLoader";

export const dynamic = "force-dynamic";

/** The loader fetches in the browser: the shell is static and appears at once,
 * while the invoice data may be slow on a cold serverless function. */
export default async function EditInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <InvoiceEditLoader id={id} />;
}
