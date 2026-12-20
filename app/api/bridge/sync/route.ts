/* eslint-disable @typescript-eslint/no-explicit-any */
// app/api/bridge/sync/route.ts
// Bridge API: Suite -> MBS Core finance event sync (REST API + Webhook)
// Loose coupling, versioning, idempotency. Does NOT touch /api/integrations/webhook.
import { NextResponse } from "next/server";
import { auth, getUserCompanyId } from "@/lib/auth";
import { applyBridgeSyncEvent } from "@/lib/bridge-apply";
import {
  validateBridgeSyncPayload,
  validateOrderPaidData,
  validateRentReceiptData,
  validateHotelBookingCheckoutData,
  validatePharmacySalePaidData,
  validateServiceContractPaidData,
  ALLOWED_EVENTS,
} from "@/lib/bridge-sync-validation.mjs";
import {
  hasBridgeServiceToken,
  isLegacyBridgeSharedTokenAllowed,
  resolveBridgeIdentity,
} from "@/lib/bridge-auth.mjs";
import { resolveBridgeCredential } from "@/lib/bridge-credentials";

export const dynamic = "force-dynamic";

const bad = (msg: string, status = 400) => NextResponse.json({ success: false, error: msg }, { status });

export async function POST(req: Request) {
  const configuredToken = process.env.MBS_BRIDGE_TOKEN || "";
  // Per-company key (preferred) or the legacy deployment token/map.
  const credential = await resolveBridgeCredential(req);
  const isService = Boolean(credential) || hasBridgeServiceToken(req, configuredToken);
  const session = await auth();
  if (!isService && !session?.user?.id) return bad("Unauthorized", 401);

  let body: any;
  try {
    body = await req.json();
  } catch {
    return bad("Invalid JSON body");
  }

  const v = validateBridgeSyncPayload(body);
  if (!v.ok) return bad(v.error as string);
  const { event, idempotencyKey, companyId: bodyCompanyId, data } = v.value!;

  const od =
    event === "rent.receipt"
      ? validateRentReceiptData(data)
      : event === "hotel.booking.checked_out"
        ? validateHotelBookingCheckoutData(data)
        : event === "pharmacy.sale.paid"
          ? validatePharmacySalePaidData(data)
          : event === "service.contract.paid"
            ? validateServiceContractPaidData(data)
            : validateOrderPaidData(data);
  if (!od.ok) return bad(od.error as string);

  let companyId: number;
  if (isService) {
    const identity = credential ? null : resolveBridgeIdentity(req);
    if (identity?.ok === false) return bad(identity.error || "Invalid bridge token mapping", 500);
    if (credential) {
      // Per-company key: the key itself decides the tenant.
      if (bodyCompanyId && Number(bodyCompanyId) !== credential.companyId) {
        return bad("company_id does not match bridge key", 403);
      }
      companyId = credential.companyId;
    } else if (identity?.ok) {
      // Tenant-bound token: do NOT trust company_id from payload.
      if (bodyCompanyId && Number(bodyCompanyId) !== identity.companyId) {
        return bad("company_id does not match bridge token mapping", 403);
      }
      companyId = identity.companyId;
    } else {
      // QW1-6 (พี่ฆังสั่ง): ปิดค่าเริ่มต้นที่รับ company_id จาก body เมื่อใช้ shared token แบบไม่ผูก tenant
      // เพื่อกัน cross-tenant attribution (SEC-02). ถ้าต้องการช่วงเปลี่ยนผ่านชั่วคราว
      // ให้ตั้ง MBS_BRIDGE_ALLOW_LEGACY_SHARED_TOKEN=true และย้ายไป MBS_BRIDGE_TOKEN_MAP ทันที
      if (!isLegacyBridgeSharedTokenAllowed()) {
        return bad("Bridge token is not tenant-mapped. Configure MBS_BRIDGE_TOKEN_MAP; legacy company_id body is disabled (SEC-02).", 403);
      }
      if (!bodyCompanyId) return bad("company_id is required for legacy shared-token sync");
      companyId = bodyCompanyId;
    }
  } else {
    if (!session?.user?.id) return bad("Unauthorized", 401);
    companyId = await getUserCompanyId(session.user.id);
  }

  const applied = await applyBridgeSyncEvent({ event, idempotencyKey, companyId, data });
  if (!applied.ok) return bad(applied.error, applied.status);
  if (applied.idempotent) {
    return NextResponse.json({ success: true, idempotent: true, sync_id: applied.syncId, result: applied.result });
  }
  return NextResponse.json({ success: true, sync_id: applied.syncId, event, company_id: companyId, result: applied.result });
}

export async function GET(req: Request) {
  const hasServiceToken = hasBridgeServiceToken(req, process.env.MBS_BRIDGE_TOKEN);
  if (!hasServiceToken) {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        {
          status: 401,
          headers: {
            "Cache-Control": "no-store",
            "WWW-Authenticate": "Bearer",
          },
        }
      );
    }
  }

  return NextResponse.json({
    success: true,
    endpoint: "/api/bridge/sync",
    version: "1.0",
    allowed_events: Array.from(ALLOWED_EVENTS),
    auth: "Bearer MBS_BRIDGE_TOKEN or session cookie",
  });
}
