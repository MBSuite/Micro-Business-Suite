/* eslint-disable @typescript-eslint/no-explicit-any, react-hooks/set-state-in-effect */
// =====================================================
// Micro Business Suite: Offline Signed License
// License key = MBS.<base64url(payload)>.<base64url(HMAC-SHA256)>
// Signed by the issuer (seller) using LICENSE_SALT.
// Verified locally at runtime — no central server needed.
// =====================================================

import crypto from "node:crypto";
import { getProductMode } from "./product-mode";
import {
  isV1Key,
  isV2Key,
  parseV2Key,
  getPublicKey,
  ed25519Verify,
} from "./license-utils";

export type LicenseType = "TRIAL" | "STANDARD" | "PROFESSIONAL" | "ENTERPRISE" | "AUDIT";
export type LicenseMode = "perpetual" | "subscription";

export interface LicensePayload {
  product: "micro-business-suite";
  mode: LicenseMode;
  license_type: LicenseType;
  licensee: string;
  company: string;
  issued_at: string;
  expires_at?: string;
  max_users: number;
  max_transactions_per_month: number;
  allowed_features: string[];
  is_audit?: boolean; // true only for AUDIT licenses (optional: old keys lack this field)
}

export interface LicenseVerifyResult {
  valid: boolean;
  payload?: LicensePayload;
  error?: string;
  reason?: string; // machine-readable: signature_mismatch | unsupported_key_version | ...
}

const KEY_VERSION = "MBS";

function getSigningSalt(): string {
  const salt = process.env.LICENSE_SALT;
  if (!salt) {
    throw new Error(
      "FATAL: LICENSE_SALT is not configured. Set LICENSE_SALT to a long random secret " +
      "to secure offline license verification."
    );
  }
  return salt;
}

function base64UrlDecode(input: string): Buffer {
  return Buffer.from(input, "base64url");
}

function hmacSignature(payloadB64: string, salt: string): string {
  return crypto.createHmac("sha256", salt).update(payloadB64).digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function nowIso(): string {
  return new Date().toISOString();
}

function isExpired(expiresAt: string): boolean {
  return new Date(expiresAt).getTime() < Date.now();
}

// กันนาฬิกาถูกย้อน (anti clock-rollback, best-effort): key ที่ออกในอนาคต
// (issued_at > now + tolerance) ต้องไม่ผ่าน เพราะเครื่องอาจถูกตั้งเวลาย้อนกลับ
// เพื่อให้ license ที่หมดอายุแล้วดูยังใช้ได้. ไม่แทนที่การตรวจ expiry ปกติ.
const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;
function isIssuedInFuture(issuedAt: string): boolean {
  const t = new Date(issuedAt).getTime();
  return Number.isFinite(t) && Date.now() + CLOCK_SKEW_TOLERANCE_MS < t;
}

// Parse a license key into its payload (signature NOT verified here)
// รับได้ทั้ง v1 (MBS.) และ v2 (MBS2.) — payload schema เดียวกัน
export function parseLicenseKey(key: string): LicensePayload | null {
  try {
    const parts = key.split(".");
    if (parts.length !== 3 || (parts[0] !== KEY_VERSION && parts[0] !== "MBS2")) return null;
    const parsed = JSON.parse(base64UrlDecode(parts[1]).toString("utf8"));
    if (parsed?.product !== "micro-business-suite") return null;
    return parsed as LicensePayload;
  } catch {
    return null;
  }
}

// Verify the license payload shape; ensures a signed-but-malformed key
// (e.g. bad enum, NaN limits, invalid date) never counts as valid.
function isDateString(v: any): v is string {
  if (typeof v !== "string" || v.length === 0) return false;
  return !isNaN(new Date(v).getTime());
}

const LICENSE_TYPES = ["TRIAL", "STANDARD", "PROFESSIONAL", "ENTERPRISE", "AUDIT"] as const;
const LICENSE_MODES = ["perpetual", "subscription"] as const;

export function validateLicensePayload(payload: Record<string, unknown>): {
  ok: true;
} | { ok: false; error: string } {
  // Field ตาม LicensePayload interface: mode/license_type/max_users/
  // max_transactions_per_month/licensee/company/issued_at/allowed_features เป็น required
  // (เฉพาะ expires_at ที่ optional) — payload เซ็นถูกแต่ขาด field สำคัญ ต้องไม่ผ่าน
  const mode = payload.mode as LicenseMode | undefined;
  if (mode === undefined || !LICENSE_MODES.includes(mode)) {
    return { ok: false, error: "License payload must include a valid mode" };
  }
  const licenseType = payload.license_type as LicenseType | undefined;
  if (licenseType === undefined || !LICENSE_TYPES.includes(licenseType)) {
    return { ok: false, error: "License payload must include a valid license_type" };
  }
  // is_audit เป็น optional (key เก่าไม่มี) แต่ถ้ามีต้องเป็น boolean เท่านั้น
  if (payload.is_audit !== undefined && typeof payload.is_audit !== "boolean") {
    return { ok: false, error: "License payload is_audit must be a boolean" };
  }
  // กันปลอม flag: is_audit=true ได้เฉพาะ license AUDIT เท่านั้น
  // (ทิศทางเดียว — key เก่าที่เป็น AUDIT แต่ไม่มี field นี้ยังใช้ได้)
  if (payload.is_audit === true && licenseType !== "AUDIT") {
    return { ok: false, error: "is_audit flag can only be set for AUDIT licenses" };
  }
  if (typeof payload.licensee !== "string" || payload.licensee.length === 0) {
    return { ok: false, error: "License payload must include a licensee" };
  }
  if (typeof payload.company !== "string" || payload.company.length === 0) {
    return { ok: false, error: "License payload must include a company" };
  }
  if (typeof payload.issued_at !== "string" || !isDateString(payload.issued_at)) {
    return { ok: false, error: "License payload must include a valid issued_at" };
  }
  if (
    typeof payload.max_users !== "number" ||
    !Number.isFinite(payload.max_users) ||
    !Number.isInteger(payload.max_users) ||
    payload.max_users < 1
  ) {
    return { ok: false, error: "License payload must include max_users as a positive integer" };
  }
  if (
    typeof payload.max_transactions_per_month !== "number" ||
    !Number.isFinite(payload.max_transactions_per_month) ||
    !Number.isInteger(payload.max_transactions_per_month) ||
    payload.max_transactions_per_month < 1
  ) {
    return { ok: false, error: "License payload must include max_transactions_per_month as a positive integer" };
  }
  if (!Array.isArray(payload.allowed_features)) {
    return { ok: false, error: "License payload must include allowed_features as an array" };
  }
  if (payload.expires_at !== undefined && !isDateString(payload.expires_at)) {
    return { ok: false, error: "License expiry date is malformed" };
  }
  return { ok: true };
}

// กฎร่วมหลัง signature ผ่าน: payload shape + expiry + product mode
// (ใช้ร่วมกันทั้ง v1 HMAC และ v2 Ed25519 — payload schema เดียวกัน)
function checkPayloadSemantics(payload: LicensePayload): LicenseVerifyResult {
  const shape = validateLicensePayload(payload as unknown as Record<string, unknown>);
  if (!shape.ok) {
    return { valid: false, error: shape.error };
  }

  if (isIssuedInFuture(payload.issued_at)) {
    return {
      valid: false,
      error: `License issued_at (${payload.issued_at}) is in the future — ตรวจสอบนาฬิกาของเครื่อง (อาจถูกย้อนเวลา)`,
      reason: "clock_rollback_suspected",
    };
  }

  if (payload.expires_at && isExpired(payload.expires_at)) {
    return { valid: false, error: `License expired on ${payload.expires_at}` };
  }

  if (payload.mode === "subscription" && getProductMode() === "perpetual") {
    return { valid: false, error: "Subscription license cannot be used in perpetual mode" };
  }

  if (getProductMode() === "subscription" && !payload.expires_at) {
    return { valid: false, error: "Subscription product requires a license with an expiry date" };
  }

  return { valid: true, payload };
}

// Fully verify a license key: signature + payload shape + expiry
export function verifyLicenseKey(key: string, salt: string): LicenseVerifyResult {
  if (typeof key !== "string" || typeof salt !== "string") {
    return { valid: false, error: "Invalid license key format" };
  }
  const parts = key.split(".");
  if (parts.length !== 3 || parts[0] !== KEY_VERSION) {
    return { valid: false, error: "Invalid license key format" };
  }

  const [version, payloadB64, sig] = parts;

  const expectedSig = hmacSignature(payloadB64, salt);
  if (!safeEqual(sig, expectedSig)) {
    return { valid: false, error: "License signature verification failed" };
  }

  const payload = parseLicenseKey(`${version}.${payloadB64}.${sig}`);
  if (!payload) {
    return { valid: false, error: "License payload is malformed" };
  }

  return checkPayloadSemantics(payload);
}

// Fully verify a v2 license key (MBS2.<payload>.<sig>) — Ed25519, verify-only
// Core ไม่มี private key → เป็นไปไม่ได้ทางคณิตศาสตร์ที่จะสร้างลายเซ็นจากฝั่งนี้
export function verifyLicenseKeyV2(key: string): LicenseVerifyResult {
  if (typeof key !== "string") {
    return { valid: false, error: "Invalid v2 license key format" };
  }
  const parsed = parseV2Key(key);
  if (!parsed) {
    return { valid: false, error: "Invalid v2 license key format" };
  }

  const publicKeys = getPublicKey();
  if (publicKeys.length === 0) {
    // fail closed — ไม่มี public key = ตรวจไม่ได้ = ไม่ยอมรับ
    return { valid: false, error: "LICENSE_PUBLIC_KEY is not configured" };
  }

  if (!ed25519Verify(parsed.payloadB64, parsed.sigB64, publicKeys)) {
    // log 1 บรรทัด: เฉพาะ tail ของลายเซ็น (ไม่ใช่ key material / payload)
    console.warn(`license v2 rejected: signature_mismatch (sig …${parsed.sigB64.slice(-8)})`);
    return {
      valid: false,
      error: "License signature verification failed",
      reason: "signature_mismatch",
    };
  }

  let payload: LicensePayload | null = null;
  try {
    const decoded = JSON.parse(base64UrlDecode(parsed.payloadB64).toString("utf8"));
    if (decoded?.product === "micro-business-suite") payload = decoded as LicensePayload;
  } catch {
    payload = null;
  }
  if (!payload) {
    return { valid: false, error: "License payload is malformed" };
  }

  return checkPayloadSemantics(payload);
}

// Dispatch ตาม prefix: MBS2. = v2 (Ed25519), MBS. = v1 (HMAC), อื่น ๆ = ปฏิเสธ
// ใช้ที่จุดที่รับ key จากภายนอก (MBS_LICENSE_KEY, bridge VERIFY, company license_key)
export function verifyLicenseKeyAuto(key: string): LicenseVerifyResult {
  if (typeof key !== "string" || key.length === 0) {
    return {
      valid: false,
      error: "unsupported_key_version",
      reason: "unsupported_key_version",
    };
  }
  if (isV2Key(key)) return verifyLicenseKeyV2(key);
  if (isV1Key(key)) {
    const salt = process.env.LICENSE_SALT;
    if (!salt) {
      return { valid: false, error: "LICENSE_SALT is not configured", reason: "license_salt_missing" };
    }
    try {
      return verifyLicenseKey(key, salt);
    } catch {
      return { valid: false, error: "License verification failed", reason: "invalid_payload" };
    }
  }
  return {
    valid: false,
    error: "unsupported_key_version",
    reason: "unsupported_key_version",
  };
}

// Verify the configured MBS_LICENSE_KEY — v2 (MBS2.) ไม่ต้องใช้ LICENSE_SALT
export function verifyConfiguredLicense(): LicenseVerifyResult {
  const key = process.env.MBS_LICENSE_KEY?.trim();
  if (!key) {
    return { valid: false, error: "MBS_LICENSE_KEY is not configured" };
  }
  if (isV2Key(key)) return verifyLicenseKeyV2(key);
  const salt = process.env.LICENSE_SALT;
  if (!salt) {
    return { valid: false, error: "LICENSE_SALT is not configured", reason: "license_salt_missing" };
  }
  try {
    return verifyLicenseKey(key, salt);
  } catch {
    return { valid: false, error: "License verification failed", reason: "invalid_payload" };
  }
}

// Fail fast if the configured license is missing / invalid / expired.
// Call at server startup (instrumentation.register) — production ships only with a valid key.
export function requireActiveLicense(): LicensePayload {
  const result = verifyConfiguredLicense();
  if (!result.valid || !result.payload) {
    throw new Error(
      `License check failed: ${result.error}. ` +
      "ออก license ใหม่ต้องทำผ่าน Micro-Business-Admin (MBA) — Core ไม่มีสิทธิ์เซ็น key"
    );
  }
  return result.payload;
}

export function isLicenseValid(): boolean {
  try {
    return verifyConfiguredLicense().valid;
  } catch {
    return false;
  }
}

export { nowIso, getSigningSalt };