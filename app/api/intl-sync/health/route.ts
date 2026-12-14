import { NextResponse } from "next/server";
export const dynamic = "force-dynamic";
export async function GET() {
  if (process.env.INTL_SYNC_HUB_ENABLED !== "true") {
    return NextResponse.json({ ok: false, enabled: false }, { status: 404 });
  }
  return NextResponse.json({
    ok: true,
    enabled: true,
    mode: "intl-sync-poc-draft",
    applyEnabled: process.env.INTL_SYNC_APPLY_ENABLED === "true",
  });
}
