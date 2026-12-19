/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from "next/server";
import { auth, getUserCompanyId } from "@/lib/auth";
import { isAdmin } from "@/lib/permissions";
import {
  ensureCustomFieldValuesSchema,
  getCustomFieldValues,
  saveCustomFieldValues,
} from "@/lib/custom-fields";

export const dynamic = "force-dynamic";

const ENTITY_PATTERN = /^[a-z][a-z0-9_]{1,40}$/;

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
  if (!(await ensureCustomFieldValuesSchema())) {
    return {
      error: NextResponse.json(
        { error: "Schema 'custom_field_values' is missing. Apply migrations/mbs_core_custom_field_values.sql first." },
        { status: 503 }
      ),
    };
  }
  return { companyId };
}

export async function GET(req: Request) {
  const g = await guard();
  if ("error" in g) return g.error;
  const { searchParams } = new URL(req.url);
  const entityType = String(searchParams.get("entityType") || "");
  const entityId = String(searchParams.get("entityId") || "");
  if (!ENTITY_PATTERN.test(entityType) || !entityId || entityId.length > 100) {
    return NextResponse.json({ error: "entityType/entityId ไม่ถูกต้อง" }, { status: 400 });
  }
  try {
    return NextResponse.json({
      success: true,
      values: await getCustomFieldValues(g.companyId, entityType, entityId),
    });
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message || e) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const g = await guard();
  if ("error" in g) return g.error;
  try {
    const body = await req.json();
    const entityType = String(body?.entityType || "");
    const entityId = String(body?.entityId || "");
    if (!ENTITY_PATTERN.test(entityType) || !entityId || entityId.length > 100) {
      return NextResponse.json({ error: "entityType/entityId ไม่ถูกต้อง" }, { status: 400 });
    }
    const values = Array.isArray(body?.values) ? body.values : [];
    if (values.length > 100) {
      return NextResponse.json({ error: "ส่งค่าได้ครั้งละไม่เกิน 100 ฟิลด์" }, { status: 400 });
    }
    const saved = await saveCustomFieldValues(
      g.companyId,
      entityType,
      entityId,
      values.map((v: any) => ({ fieldId: Number(v?.fieldId), value: String(v?.value ?? "") }))
    );
    return NextResponse.json({ success: true, saved });
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message || e) }, { status: 500 });
  }
}
