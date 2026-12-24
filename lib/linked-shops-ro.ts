import "server-only";
import { queryReadOnly, hasShopRoDatabaseUrl } from "@/lib/db-ro";

export type CoreLinkedShopRow = {
  module: string;
  shop_code: string;
  shop_name: string | null;
  core_company_id: number;
  linked_at: Date | string | null;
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
    values.push(params.coreCompanyId);
    where = `WHERE core_company_id = $${values.length}`;
  }
  values.push(limit);
  const { rows } = await queryReadOnly(
    `SELECT module, shop_code, shop_name, core_company_id, linked_at
     FROM core_linked_shops
     ${where}
     ORDER BY linked_at DESC NULLS LAST
     LIMIT $${values.length}`,
    values
  );
  return rows as CoreLinkedShopRow[];
}
