// app/api/bridge/link/linked-shops-ro/route.ts
// Read-only view of shops linked to Core (MBA-provided core_linked_shops view).
// Uses SHOP_RO_DATABASE_URL (mbs_core_ro). Does not use main Core write role.
import { NextResponse } from "next/server";
import { auth, getUserCompanyId } from "@/lib/auth";
import { isAdmin, isSuperAdmin } from "@/lib/permissions";
import { hasShopRoDatabaseUrl, listLinkedShopsRO } from "@/lib/linked-shops-ro";
import { toIso } from "@/lib/module-link-validation.mjs";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  if (!(await isAdmin(session.user.id))) {
    return NextResponse.json({ success: false, error: "Permission denied" }, { status: 403 });
  }

  if (!hasShopRoDatabaseUrl()) {
    return NextResponse.json({
      success: false,
      error: "SHOP_RO_DATABASE_URL is not configured",
      code: "SHOP_RO_DATABASE_URL_MISSING",
    }, { status: 503 });
  }

  const url = new URL(req.url);
  const all = url.searchParams.get("all") === "1";
  const superAdmin = await isSuperAdmin(session.user.id);
  const scopeAll = all && superAdmin;
  const companyId = scopeAll ? null : await getUserCompanyId(session.user.id);

  try {
    const rows = await listLinkedShopsRO({ coreCompanyId: companyId });
    return NextResponse.json({
      success: true,
      source: "core_linked_shops",
      read_only: true,
      all: scopeAll,
      shops: rows.map((row) => ({
        module: row.module,
        shop_code: row.shop_code,
        shop_name: row.shop_name,
        core_company_id: Number(row.core_company_id),
        linked_at: toIso(row.linked_at),
      })),
    });
  } catch (error: any) {
    return NextResponse.json({
      success: false,
      error: error?.message || "Cannot read linked shops view",
    }, { status: 500 });
  }
}
