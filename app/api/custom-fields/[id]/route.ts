/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from "next/server";
import { auth, getUserCompanyId } from "@/lib/auth";
import { isAdmin } from "@/lib/permissions";
import {
  deleteCustomField,
  ensureCustomFieldsSchema,
  updateCustomField,
  validateCustomFieldInput,
} from "@/lib/custom-fields";

export const dynamic = "force-dynamic";

async function guard(idParam: string) {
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
  const id = Number(idParam);
  if (!Number.isInteger(id) || id <= 0) {
    return { error: NextResponse.json({ error: "id ไม่ถูกต้อง" }, { status: 400 }) };
  }
  return { companyId, id };
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await guard(id);
  if ("error" in g) return g.error;
  try {
    const body = await req.json();
    const invalid = validateCustomFieldInput(body);
    if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
    const field = await updateCustomField(g.companyId, g.id, body);
    if (!field) return NextResponse.json({ error: "ไม่พบฟิลด์ หรือไม่มีข้อมูลให้แก้" }, { status: 404 });
    return NextResponse.json({ success: true, field });
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message || e) }, { status: 500 });
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await guard(id);
  if ("error" in g) return g.error;
  try {
    const deleted = await deleteCustomField(g.companyId, g.id);
    if (!deleted) return NextResponse.json({ error: "ไม่พบฟิลด์" }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message || e) }, { status: 500 });
  }
}
