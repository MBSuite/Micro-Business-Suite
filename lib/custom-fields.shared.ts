// Shared (client-safe) definitions for Custom Forms / Custom Fields.
// No database imports here so client components can use these too.

export const CUSTOM_FIELD_MODULES = [
  "contact",
  "product",
  "invoice",
  "quotation",
  "expense",
  "journal",
] as const;
export type CustomFieldModule = (typeof CUSTOM_FIELD_MODULES)[number];

export const CUSTOM_FIELD_TYPES = [
  "text",
  "textarea",
  "number",
  "date",
  "select",
  "checkbox",
] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

export interface CustomFieldDef {
  id: number;
  company_id: number;
  module: string;
  field_key: string;
  label: string;
  field_type: CustomFieldType;
  options: string | null;
  required: boolean;
  sort_order: number;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface CustomFieldInput {
  module: string;
  field_key: string;
  label: string;
  field_type?: CustomFieldType;
  options?: string | null;
  required?: boolean;
  sort_order?: number;
  is_active?: boolean;
}

const KEY_PATTERN = /^[a-z][a-z0-9_]{1,60}$/;

export function validateCustomFieldInput(input: Partial<CustomFieldInput>): string | null {
  if (input.module !== undefined && !CUSTOM_FIELD_MODULES.includes(input.module as CustomFieldModule)) {
    return "โมดูลไม่ถูกต้อง";
  }
  if (input.field_key !== undefined && !KEY_PATTERN.test(input.field_key)) {
    return "คีย์ฟิลด์ต้องขึ้นต้นด้วยตัวอักษรพิมพ์เล็ก และมีได้เฉพาะ a-z, 0-9, _ (2–61 ตัว)";
  }
  if (input.label !== undefined && (input.label.trim().length < 1 || input.label.length > 200)) {
    return "ป้ายชื่อฟิลด์ต้องยาว 1–200 ตัวอักษร";
  }
  if (input.field_type !== undefined && !CUSTOM_FIELD_TYPES.includes(input.field_type)) {
    return "ชนิดฟิลด์ไม่ถูกต้อง";
  }
  if (input.options !== undefined && input.options !== null && input.options.length > 2000) {
    return "ตัวเลือกยาวเกิน 2000 ตัวอักษร";
  }
  return null;
}
