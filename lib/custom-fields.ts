// Custom Forms / Custom Fields definitions (server-side DB access).
// Client-safe types/constants live in lib/custom-fields.shared.ts.
import { query } from "@/lib/db";
import type { CustomFieldDef, CustomFieldInput } from "@/lib/custom-fields.shared";

export {
  CUSTOM_FIELD_MODULES,
  CUSTOM_FIELD_TYPES,
  validateCustomFieldInput,
} from "@/lib/custom-fields.shared";
export type {
  CustomFieldDef,
  CustomFieldInput,
  CustomFieldModule,
  CustomFieldType,
} from "@/lib/custom-fields.shared";

export async function ensureCustomFieldsSchema(): Promise<boolean> {
  try {
    const { rows } = await query(
      `SELECT 1 FROM information_schema.tables
       WHERE table_name = 'custom_field_defs' LIMIT 1`
    );
    return rows.length > 0;
  } catch {
    return false;
  }
}

export async function listCustomFields(companyId: number): Promise<CustomFieldDef[]> {
  const res = await query(
    `SELECT id, company_id, module, field_key, label, field_type, options,
            required, sort_order, is_active, created_at, updated_at
     FROM custom_field_defs
     WHERE company_id = $1
     ORDER BY module, sort_order, id`,
    [companyId]
  );
  return res.rows as CustomFieldDef[];
}

export async function createCustomField(
  companyId: number,
  input: CustomFieldInput
): Promise<CustomFieldDef> {
  const res = await query(
    `INSERT INTO custom_field_defs
      (company_id, module, field_key, label, field_type, options, required, sort_order, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING *`,
    [
      companyId,
      input.module,
      input.field_key,
      input.label.trim(),
      input.field_type ?? "text",
      input.options ?? null,
      input.required ?? false,
      input.sort_order ?? 0,
      input.is_active ?? true,
    ]
  );
  return res.rows[0] as CustomFieldDef;
}

export async function updateCustomField(
  companyId: number,
  id: number,
  patch: Partial<CustomFieldInput>
): Promise<CustomFieldDef | null> {
  const allowed: (keyof CustomFieldInput)[] = [
    "label",
    "field_type",
    "options",
    "required",
    "sort_order",
    "is_active",
  ];
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const key of allowed) {
    if (patch[key] !== undefined) {
      values.push(patch[key]);
      sets.push(`${key} = $${values.length}`);
    }
  }
  if (sets.length === 0) return null;
  values.push(companyId, id);
  const res = await query(
    `UPDATE custom_field_defs
     SET ${sets.join(", ")}, updated_at = NOW()
     WHERE company_id = $${values.length - 1} AND id = $${values.length}
     RETURNING *`,
    values
  );
  return (res.rows[0] as CustomFieldDef) ?? null;
}

export async function deleteCustomField(companyId: number, id: number): Promise<boolean> {
  const res = await query(
    `DELETE FROM custom_field_defs WHERE company_id = $1 AND id = $2 RETURNING id`,
    [companyId, id]
  );
  return res.rows.length > 0;
}
