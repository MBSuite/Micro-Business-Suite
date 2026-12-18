/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from "next/server";
import { auth, getUserCompanyId } from "@/lib/auth";
import { isAdmin } from "@/lib/permissions";
import {
  createCustomField,
  ensureCustomFieldsSchema,
  listCustomFields,
  validateCustomFieldInput,
} from "@/lib/custom-fields";

export const dynamic = "force-dynamic";

async function guard() {
  const session = await auth();
  if (!session?.user?.id) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const [admin, companyId] = await Promise.all([
    isAdmin(session.user.id),
    getUserCompanyId(session.user.id),
  ]);
  if (!admin) {
    return { error: NextResponse.json({ error: "Permission denied" }, { status: 403 }) };
  }
  if (!(await ensureCustomFieldsSchema())) {
    return {
      error: NextResponse.json(
        { error: "Schema 'custom_field_defs' is missing. Apply migrations/mbs_core_custom_field_defs.sql first." },
        { status: 503 }
      ),
    };
  }
  return { companyId };
}

export async function GET() {
  const g = await guard();
  if ("error" in g) return g.error;
  try {
    return NextResponse.json({ success: true, fields: await listCustomFields(g.companyId) });
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message || e) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const g = await guard();
  if ("error" in g) return g.error;
  try {
    const body = await req.json();
    const invalid = validateCustomFieldInput(body);
    if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
    if (!body.module || !body.field_key || !body.label) {
      return NextResponse.json({ error: "ต้องระบุ module, field_key และ label" }, { status: 400 });
    }
    const field = await createCustomField(g.companyId, {
      module: body.module,
      field_key: body.field_key,
      label: body.label,
      field_type: body.field_type,
      options: body.options ?? null,
      required: body.required,
      sort_order: body.sort_order,
      is_active: body.is_active,
    });
    return NextResponse.json({ success: true, field }, { status: 201 });
  } catch (e: any) {
    if (String(e?.code) === "23505") {
      return NextResponse.json({ error: "มีคีย์ฟิลด์นี้อยู่แล้วในโมดูลนี้" }, { status: 409 });
    }
    return NextResponse.json({ error: String(e?.message || e) }, { status: 500 });
  }
}
