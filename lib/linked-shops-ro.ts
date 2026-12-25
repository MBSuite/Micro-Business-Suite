import "server-only";
import { queryReadOnly, hasShopRoDatabaseUrl } from "@/lib/db-ro";

export type CoreLinkedShopRow = {
  module: string;
  code: string;
  name: string | null;
  core_company_id: string | number;
};

export { hasShopRoDatabaseUrl };

export async function listLinkedShopsRO(params?: {
  coreCompanyId?: number | null;
  limit?: number;
}): Promise<CoreLinkedShopRow[]> {
  const limit = Math.min(Math.max(params?.limit ?? 200, 1), 500);
  const values: unknown[] = [];
  let where = "";
  if (params?.coreCompanyId != null) {
    // core_linked_shops.core_company_id is text in DB view; compare as text.
    values.push(String(params.coreCompanyId));
    where = `WHERE core_company_id = $${values.length}`;
  }
  values.push(limit);
  const { rows } = await queryReadOnly(
    `SELECT module, code, name, core_company_id
     FROM core_linked_shops
     ${where}
     ORDER BY module, code
     LIMIT $${values.length}`,
    values
  );
  return rows as CoreLinkedShopRow[];
}
