import "server-only";
import { query } from "@/lib/db";

export type AuditLogInput = {
  actorUserId?: string | number | null;
  actorRole?: string | null;
  companyId?: string | number | null;
  action: string;
  targetType?: string | null;
  targetId?: string | number | null;
  result: "success" | "fail" | "denied" | "error";
  ip?: string | null;
  userAgent?: string | null;
  meta?: Record<string, unknown>;
};

function cleanText(v: unknown, max = 255): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s) return null;
  return s.slice(0, max);
}

export function getRequestIp(req: Request): string | null {
  const h = req.headers;
  const xf = h.get("x-forwarded-for");
  if (xf) return xf.split(",")[0]?.trim().slice(0, 255) || null;
  return cleanText(h.get("x-real-ip"));
}

export function getRequestUserAgent(req: Request): string | null {
  return cleanText(req.headers.get("user-agent"), 512);
}

/**
 * Best-effort central audit log writer. Never throws (logging must not break
 * the main flow). Callers must not pass secrets/tokens/passwords in meta.
 */
export async function writeAuditLog(input: AuditLogInput): Promise<void> {
  try {
    await query(
      `INSERT INTO audit_logs
        (actor_user_id, actor_role, company_id, action, target_type, target_id, result, ip, user_agent, meta)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`,
      [
        cleanText(input.actorUserId),
        cleanText(input.actorRole, 64),
        cleanText(input.companyId),
        cleanText(input.action, 128) || "unknown",
        cleanText(input.targetType, 128),
        cleanText(input.targetId),
        cleanText(input.result, 32) || "error",
        cleanText(input.ip),
        cleanText(input.userAgent, 512),
        JSON.stringify(input.meta ?? {}),
      ]
    );
  } catch (error) {
    console.error("writeAuditLog failed:", error instanceof Error ? error.message : String(error));
  }
}
