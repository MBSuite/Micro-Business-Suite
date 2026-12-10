#!/usr/bin/env node
// =====================================================
// Micro Business Suite — License Key Issuer, interactive (DISABLED)
//
// RETIRED 2026-12-10: license issuance/renewal moved to
// Micro-Business-Admin (MBA) — the sole license authority
// (policy 2026-11-25, LICENSE_STANDARD.md N1).
//
// This file is kept as evidence of the old CLI shape only.
// It contains NO signing logic: no HMAC, no secret material,
// no key assembly. Calling it always throws.
// =====================================================

// Original interactive flow asked step by step:
//   license type → mode (perpetual/subscription) → company → licensee email
//   → max_users → max_transactions/month → expires (subscription only)
// then signed a key and wrote a copy under .secure/licenses/ (mode 0600).

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function issueLicenseQuick() {
  throw new Error("License issuance moved to Micro-Business-Admin (2026-11-25)");
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  try {
    issueLicenseQuick();
  } catch (error) {
    console.error(`❌ ${error instanceof Error ? error.message : String(error)}`);
    console.error("ออก/ต่อ license ทั้งหมดทำที่ Micro-Business-Admin (MBA) — Core ไม่เซ็น key อีกต่อไป");
    process.exit(1);
  }
}
