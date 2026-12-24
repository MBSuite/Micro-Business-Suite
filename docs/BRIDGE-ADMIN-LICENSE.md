# Bridge: Admin License (Core ← micro-admin)

> **อัปเดต 2026-12-10 (TASK-CORE-001):** license authority ย้ายไป **Micro-Business-Admin (MBA)** ทั้งหมดตาม `LICENSE_STANDARD.md` N1 (นโยบาย 2026-11-25)
> — endpoint นี้เหลือ `VERIFY` อย่างเดียว; `ISSUE`/`RENEW`/`REVOKE` ตอบ `410` + `code: LICENSE_AUTHORITY_MBA`
> บันทึกเดิมของ flow ISSUE/RENEW/REVOKE (E2E 2026-11-21) เก็บไว้ด้านล่างเพื่ออ้างอิง แต่ **ไม่ใช่พฤติกรรมปัจจุบัน**
>
> **Phase A (2026-12-25, docs alignment):** เอกสารนี้เกี่ยวกับ `license_key` (MBA authority) เท่านั้น — **ไม่ใช่** `link_code` / Shop Affiliation Key (CORE ออกเพื่อผูกลูกข่าย). ดูคำศัพท์กลางและ inventory ที่ `CORE-POLICY-INVENTORY-2026-12-25.md`

## 1. สถานะปัจจุบัน

- logic verify อยู่ที่ Core (`lib/license.ts` — verify-only, ไม่มี `createLicenseKey` แล้ว)
- endpoint: `POST /api/bridge/admin-license` (ไฟล์ `app/api/bridge/admin-license/route.ts`)
- รองรับ `VERIFY` เท่านั้น — ตรวจ key `MBS.<payload>.<hmac>` (v1) หรือ `MBS2.<payload>.<sig>` (v2) ด้วย material ที่ Core มีสิทธิ์ใช้ตรวจเท่านั้น
- Core ทำได้เฉพาะ **verify/consume** `license_key` ที่ MBA ออก; ห้ามออก/ต่อ/ระงับ/เซ็น license

## 2. Authentication (fail closed — คงเดิม)

- ใช้ `MBS_ADMIN_LICENSE_TOKEN` (token เฉพาะงานนี้) ผ่าน `Authorization: Bearer <token>`
- ตรวจด้วย `hasBridgeServiceToken()` (constant-time compare)
- **ห้ามใช้ `MBS_BRIDGE_TOKEN` ซ้ำ** (token นั้นเป็นของ Core ↔ 6 modules)
- ถ้าไม่ได้ตั้ง token → ตอบ **503** ทันที; token ผิด → **401**

## 3. Actions

| action | ผล | สถานะ |
|---|---|---|
| `VERIFY` | เรียก `verifyLicenseKey(key, getSigningSalt())` คืน `valid/payload/error` | ✅ ใช้งานได้ |
| `ISSUE` | — | ❌ `410 LICENSE_AUTHORITY_MBA` (ย้ายไป MBA) |
| `RENEW` | — | ❌ `410 LICENSE_AUTHORITY_MBA` (ย้ายไป MBA) |
| `REVOKE` | — | ❌ `410 LICENSE_AUTHORITY_MBA` (ย้ายไป MBA) |

## 4. ตัวอย่างเรียก VERIFY

```bash
curl -sS -X POST http://localhost:3001/api/bridge/admin-license \
  -H "Authorization: Bearer $MBS_ADMIN_LICENSE_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"action":"VERIFY","key":"MBS.<payload>.<sig>"}'
```

---

## ภาคผนวก: บันทึกเดิม (2026-11-21 — flow ที่ถูกปิดแล้ว)

เอกสารต้นฉบับระบุว่า micro-admin สั่งออก/ต่ออายุ/ระงับ/ตรวจ license ผ่าน bridge นี้
โดย Core เป็นคนเซ็น key + เขียน `companies` / `subscription_events`
— การออก/ต่อ/ระงับทั้งหมดย้ายไป MBA แล้ว; guard `pnpm check:license-authority`
จะ exit 1 หากมี `createLicenseKey` กลับมาใน Core

### สถานะการทดสอบเดิม (ก่อนปิด)

- `npx tsc --noEmit` ✅ · `npx eslint app/api/bridge/admin-license/route.ts` ✅
- `npm test` ✅ (รวม `tests/admin-license-bridge.test.mjs`)
- integration dry-run กับ Neon: ดูบันทึกใน micro-admin `docs/IMPACT-license-write-core-bridge.md`
- **E2E เขียนจริงผ่านแล้ว (2026-11-21, ได้รับอนุมัติจากพี่ฆัง):** `ISSUE`/`VERIFY`/`REVOKE` ผ่าน bridge → Neon สำเร็จ
  - company 12 ตอนนั้นเหลือสถานะ `Revoked`; backup state เดิมที่ `/tmp/opencode/license-e2e-backup-company12.json`
