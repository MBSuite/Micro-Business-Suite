// =====================================================
// License key v2 utilities — Ed25519 verify-only (CORE-002 เฟส 2a)
// Key format: MBS2.<payload_b64url>.<sig_b64url>
//   sig = Ed25519 detached signature ของ bytes ที่ได้จาก
//   Buffer.from(payload_b64url, "base64url")
// Core ถือเฉพาะ PUBLIC key (LICENSE_PUBLIC_KEY, หลายดอกคั่นด้วย ,)
// — ไม่มี private key / ไม่มี HMAC ในไฟล์นี้
// =====================================================

import crypto, { type KeyObject } from "node:crypto";

export const LICENSE_V1_PREFIX = "MBS.";
export const LICENSE_V2_PREFIX = "MBS2.";

export function isV1Key(key: string): boolean {
  return key.startsWith(LICENSE_V1_PREFIX);
}

export function isV2Key(key: string): boolean {
  return key.startsWith(LICENSE_V2_PREFIX);
}

// แยก MBS2.<payloadB64>.<sigB64> — ไม่ verify ตรงนี้
export function parseV2Key(key: string): { payloadB64: string; sigB64: string } | null {
  const parts = key.split(".");
  if (parts.length !== 3 || parts[0] !== "MBS2") return null;
  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;
  return { payloadB64, sigB64 };
}

function parsePublicKeyEntry(entry: string): KeyObject | null {
  const trimmed = entry.trim();
  if (!trimmed) return null;
  // รูปแบบที่รองรับ: base64 ของ SPKI DER (compact) หรือ PEM string ตรง ๆ
  try {
    const der = Buffer.from(trimmed, "base64");
    return crypto.createPublicKey({ key: der, format: "der", type: "spki" });
  } catch {
    // fall through to PEM
  }
  try {
    return crypto.createPublicKey(trimmed);
  } catch {
    return null;
  }
}

// LICENSE_PUBLIC_KEY = base64 SPKI DER 1 ดอก หรือหลายดอกคั่นด้วย , (รองรับ rotate)
// คืน KeyObject[] — array ว่าง = ยังไม่ตั้งค่า (caller ต้อง fail closed)
export function getPublicKey(): KeyObject[] {
  const raw = process.env.LICENSE_PUBLIC_KEY?.trim();
  if (!raw) return [];
  const keys: KeyObject[] = [];
  for (const entry of raw.split(",")) {
    const key = parsePublicKeyEntry(entry);
    if (key) keys.push(key);
  }
  return keys;
}

// Ed25519 verify: true ถ้าลายเซ็นตรงกับ public key ดอกใดดอกหนึ่ง
export function ed25519Verify(
  payloadB64: string,
  sigB64: string,
  publicKeys: KeyObject[]
): boolean {
  if (publicKeys.length === 0) return false;
  const data = Buffer.from(payloadB64, "base64url");
  const sig = Buffer.from(sigB64, "base64url");
  for (const key of publicKeys) {
    try {
      if (crypto.verify(null, data, key, sig)) return true;
    } catch {
      // key/sig shape ผิด — ลองดอกถัดไป
    }
  }
  return false;
}
