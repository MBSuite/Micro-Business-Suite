# MBS License Standard v1 — แหล่งความจริงเดียวสำหรับ 7 โมดูล

| รายการ | ค่า |
| --- | --- |
| Status | **Authoritative** — ทุก module ต้องปฏิบัติตาม ห้ามตีความใหม่ |
| Owner | พี่ฆัง (owner) · ดูแลโดย OpenCode |
| ที่อยู่ | ไฟล์นี้ = `/home/neon13/workspaces/employee1/MBSuite/00-PRODUCTS/Micro-Business-Suite/docs/LICENSE_STANDARD.md` |
| ใช้กับ | `Micro-Business-Suite` (Core) + 7 modules: `Service`, `Retail`, `Rental`, `Pharmacy`, `Hotel`, `FNB`, `Contracts` |
| อ้างอิงรายละเอียด | `../Micro-Business-Admin/docs/PRD-user-license-management.md` |
| อัปเดตล่าสุด | 2026-12-10 (N1 เปลี่ยน 2026-11-25 — license authority ย้ายไป MBA) |

---

## 0. วิธีใช้งาน (สำหรับ AI ทุกตัวในทุก repo)

1. **อ่านไฟล์นี้ก่อนเขียนโค้ด/ออกแบบ license ในทุก module** — ใช้ absolute path ด้านบน
2. ถ้าคำสั่งใน repo ขัดกับไฟล์นี้ → **หยุดแล้วถามพี่ฆัง** ห้ามเลือกเอง
3. ห้ามอ้างความทรงจำเก่าหรือเอกสารเก่าที่ขัดกับไฟล์นี้ — ตรวจจากโค้ดจริง + ไฟล์นี้เท่านั้น
4. หลังแก้โค้ดต้องอัปเดต docs ใน repo ที่แก้ให้ตรงกัน 100% (Anti-Drift)

---

## 1. สิ่งที่ห้ามผิด (Non-negotiables)

| # | กฎ |
| --- | --- |
| N1 | **MBA (Micro-Business-Admin) คือ license authority เพียงผู้เดียว** — เป็นผู้ออก/ต่อ/ระงับ license ทั้งหมด (มีผลนโยบาย 2026-11-25, บังคับใช้จริง 2026-12-10) · **Core และทุก module ห้ามออก/ต่อ license เอง**: ปิด UI, ปิด endpoint, ห้ามเซ็น key (`createLicenseKey`), ห้าม auto-issue · Core ทำได้เฉพาะ **ตรวจสอบ/consume** key ที่ MBA ออก (verify ด้วย `LICENSE_SALT` + format `MBS.<payload>.<hmac>` เดิม — key เก่ายังใช้ได้ ไม่ต้องออกใหม่) |
| N2 | ทุก module ที่สมัครตรงต้องได้ **subscription license ทันที** — ไม่มี license = ขายไม่ได้ |
| N3 | `AUDIT` เป็น license **ประเภทแยก** สำหรับ audit-test user — ห้ามใช้ `TRIAL`/`PROFESSIONAL` แทน |
| N4 | `AUDIT` ออกได้เฉพาะ **superadmin** เท่านั้น; ตั้ง `companies.is_audit = true`; บันทึก `subscription_events` |
| N5 | `mode = subscription` ต้องมี `expires_at` เสมอ; `mode = perpetual` ห้ามมี subscription key |
| N6 | ออก/ต่ออายุ license → `trial_end = NULL`, `last_renewed_at = NOW()` เสมอ |
| N7 | ใช้ Bridge API แบบ authenticated — **ห้าม cross-database**, ห้ามใช้ `MBS_COMPANY_ID` scope request |
| N8 | ถ้า Bridge ล้มเหลว **ห้ามบล็อก registration** → ทำ outbox/retry + แสดงสถานะใน UI |
| N9 | Production ต้องมี `LICENSE_SALT` / `SESSION_SECRET ≥ 32` หรือ fail fast — ห้าม fallback/hardcode |
| N10 | AI ทำได้แค่ local commit — **ห้าม push / deploy / login Vercel / แก้ prod DB** |

### 1.1 นิยามคำศัพท์บังคับ (Canonical Terms) — กันสับสน

| คำ | ความหมาย | เจ้าของ |
|---|---|---|
| `license_key` | License ที่ออก/ต่ออายุ/ระงับสำหรับบริษัท/ลูกข่าย | **MBA เท่านั้น** (CORE ห้ามออก/ต่อ/ระงับ/เซ็น) |
| `link_code` / Shop Affiliation Key | คีย์เชื่อมโยง one-time สำหรับผูกโมดูลร้านค้าลูกข่ายเข้ากับ Core company | **CORE ออกได้** (เพื่อ affiliation เท่านั้น) — **ไม่ใช่ license** |
| `shop_code` | รหัสร้านจากโมดูล (`mbs_*_shops.code` ตามนโยบาย) | โมดูลต้นทาง/ข้อมูลร้าน |
| `company_id` (`companies.id`) | รหัสบริษัท/tenant ภายใน Core DB | Core data model |

**ข้อบังคับ:** ห้ามใช้คำว่า "license key" แทน link code และห้ามใช้ `company_id` ปนกับ `shop_code`.

### 1.2 ขอบเขต CORE (อัปเดตตามนโยบาย CORE v1.0 / Phase A เอกสาร)

- CORE รับผิดชอบเฉพาะร้านค้า/แฟรนไชส์/บริษัทในเครือที่สมัครเข้าร่วมเครือภายใต้ CORE (ไม่ยุ่งร้าน Standalone ที่ไม่ได้อยู่ภายใต้ CORE)
- CORE ออก `link_code` (Shop Affiliation Key) เพื่อผูกเชื่อมโยงโมดูลลูกข่ายเข้ากับเครือ CORE; **ไม่ใช่การออก license**
- CORE ทำได้เฉพาะ **verify/consume** `license_key` ที่ MBA ออก; ห้ามออก/ต่อ/ระงับ/เซ็น license
- ฐานข้อมูลกลาง (Online Neon / Offline Docker) และงาน sync ทั้งหมดเป็นความรับผิดชอบของ **MBA** (Single Point of Contact)
- เป้าหมาย Phase B (ยังไม่ลงมือ): CORE อ่านข้อมูลลูกข่ายแบบ Read-Only DB Role + View/RLS ที่ MBA เตรียมให้ เฉพาะรหัสร้านที่ผูกคีย์กับ CORE เท่านั้น; **ยังไม่เปลี่ยน connection ปัจจุบันจนกว่าจะออกแบบร่วมกับ MBA และได้รับอนุมัติ**

---

## 2. รูปแบบ Key (ห้ามเปลี่ยน)

```
MBS.<base64url(payload)>.<base64url(HMAC-SHA256(payloadB64, LICENSE_SALT))>
```

- verify แบบ offline ด้วย `LICENSE_SALT`, เปรียบเทียบด้วย `timingSafeEqual`
- `product = "micro-business-suite"` เสมอ
- Implementation ฝั่ง verify: `Micro-Business-Suite/lib/license.ts` (`verifyLicenseKey`, `validateLicensePayload`, `parseLicenseKey`) — **ไม่มี `createLicenseKey` แล้ว**; ตัวเซ็นอยู่ที่ MBA เท่านั้น

### Payload (required ทั้งหมด ยกเว้น `expires_at`)

`product`, `mode`, `license_type`, `licensee`, `company`, `issued_at`, `max_users`, `max_transactions_per_month`, `allowed_features`
`expires_at` → **บังคับเมื่อ subscription**

---

## 3. Tier Matrix (ห้ามเพิ่ม/ลดเอง)

| Tier | users | tx/เดือน | หมายเหตุ |
| --- | --- | --- | --- |
| `TRIAL` | 1 | 30 | 30 วัน (`trialEndFromNow()`) **ห้ามออก key** — เป็นสถานะสมัครเอง |
| `STANDARD` | 3 | 500 | **default สำหรับสมัครตรงทุก module** |
| `PROFESSIONAL` | 5 | 2000 | |
| `ENTERPRISE` | 20 | 10000 | |
| `AUDIT` | 5 | 2000 | features = PROFESSIONAL + `audit_mode`; subscription เสมอ; `is_audit=true`; **ห้ามได้** `multi_company`/`api_access`/`custom_branding` (สงวน ENTERPRISE) |

Source ของ matrix: `Micro-Business-Suite/lib/license-packages.ts` — แก้ที่เดียว ทุก module ได้ผลเหมือนกัน

---

## 4. ที่อยู่ของข้อมูล (Core shared DB)

ตาราง `companies`: `license_key`, `plan_type`, `max_users`, `subscription_status`, `expiry_date`, `trial_end`, `last_renewed_at`, `price_amount`, `price_currency`, `notes`, **`is_audit`** (ใหม่)
ตาราง `subscription_events`: ทุกการ ISSUE/RENEW/SUSPEND/RESUME/NOTE บันทึก `license_type`, `license_key`, `expires_at`, `payload` (JSONB — ใส่ `is_audit` ในนี้)

Migration: `migrations/mbs_core_add_audit_license.sql` (ลงทะเบียนใน `scripts/bootstrap-init-db.mjs` แล้ว)

---

## 5. สิ่งที่แต่ละ module ต้องทำ (Checklist ต่อ repo)

- [ ] อ่าน `LICENSE_STANDARD.md` นี้ก่อนเริ่มงาน
- [ ] ตรวจว่า repo มีชั้น license enforcement เองไหม → ถ้ามี ให้ถอดออก ใช้ Core เป็นแหล่งเดียว (เก็บได้แค่ env `MBS_LICENSE_KEY` placeholder)
- [ ] Registration flow: สมัครตรง → ให้ **MBA** ออก `STANDARD`/subscription (Core/module ไม่ออกเอง; เรียกผ่าน Bridge `VERIFY` ได้เฉพาะตรวจ key)
- [ ] UI แสดงสถานะ license + วันหมดอายุ + badge `AUDIT` ถ้าเป็น audit user
- [ ] `.env.example` มีแค่ placeholder — ค่าจริงอยู่ใน `.env` (gitignored)
- [ ] Migration ใหม่ของ module ใช้ prefix `mbs_<module>_<what>` และตาม `docs/MODULE_MIGRATION_RUNBOOK.md`
- [ ] อัปเดต `README.md` / `MAINTENANCE.md` / `AGENTS.md` ให้ตรงโค้ดก่อนสรุปงาน
- [ ] รัน `typecheck` / `lint` / `build` แล้วรายงาน commit hash (local only)

---

## 6. ข้อความสั่งแบบ copy-paste (ใช้กับ AI ใน 6 repo ที่เหลือ)

ดูไฟล์ `AI_BRIEF-license-standard.md` ในโฟลเดอร์เดียวกัน — คัดลอกไปวางแล้วเปลี่ยนชื่อ module เดียวเท่านั้น

---

## 7. การตรวจความสอดคล้อง (รันจริง ห้ามเดา)

```bash
# ตรวจว่าทุก repo อ้าง standard เดียวกัน
grep -rn "LICENSE_STANDARD.md" \
  /home/neon13/workspaces/employee1/MBSuite/00-PRODUCTS/Micro-Business-*/AGENTS.md \
  /home/neon13/workspaces/employee1/MBSuite/00-PRODUCTS/Micro-Business-*/README.md

# ตรวจว่าไม่มี repo ไหน (ยกเว้น MBA) copy license logic / ตัวเซ็น key ไปเอง
grep -rln "createLicenseKey\|verifyLicenseKey\|LICENSE_PACKAGES" \
  /home/neon13/workspaces/employee1/MBSuite/00-PRODUCTS/Micro-Business-*/lib \
  --include='*.ts' | grep -v -e Micro-Business-Suite -e Micro-Business-Admin

# Core ต้องไม่มีการเซ็น key เหลืออยู่
cd /home/neon13/workspaces/employee1/MBSuite/00-PRODUCTS/Micro-Business-Suite && pnpm check:license-authority
```

ผลที่คาด: บรรทัดแรกเจอ pointer ในทุก repo; บรรทัดที่สอง **ไม่มีผลลัพธ์** (ยกเว้น Core verify-only และ MBA authority); guard exit 0

---

## 8. ผลตรวจ live 2026-11-21 (ข้อเท็จจริงที่ต้องยึด)

### 8.1 Production DB = **Neon** `ep-delicate-base-b31rx7ol` (ap-southeast-1)

ตรวจจาก `.env.local` (DATABASE_URL/POSTGRES_URL/UNPOOLED/NEON_DATA_API ชี้ neon.tech), `lib/db.ts`, `next.config.ts` CSP, `docs/DECISIONS.md:55-56` (Vercel prod มี Neon env vars เท่านั้น), `docs/PRODUCTION_MIGRATION_RESULTS.md`
→ ยังต้องตรวจซ้ำก่อนรัน migration ทุกครั้งตาม runbook; AI ห้าม login Vercel ให้พี่ฆังตรวจ Dashboard เอง

### 8.2 🚨 `PRODUCT_MODE` — จุดบล็อกที่ต้องตรวจก่อน implement

`.env.local` = `perpetual` แต่ `lib/license.ts::verifyLicenseKey()` ปฏิเสธ subscription key ทันทีเมื่อ `PRODUCT_MODE=perpetual`
ถ้า Vercel production เป็น `perpetual` → **subscription license ที่ออกให้ลูกค้าสมัครตรงจะ verify ไม่ผ่าน** ทำให้เป้าหมายหลักของมาตรฐานนี้ล้มเหลว
→ **MISSING:** ให้พี่ฆังตรวจค่า `PRODUCT_MODE` บน Vercel แล้วตัดสินก่อน implement (เปลี่ยนเป็น subscription หรือแก้กฎ verify) ห้าม AI เดาหรือเปลี่ยนเอง

### 8.3 `audit_mode` — feature เดียวพอ แต่ต้องเลือกให้ชัดว่าเป็น gate หรือ label

- `KNOWN_FEATURES` derive จาก `LICENSE_PACKAGES` → ได้ `audit_mode` อัตโนมัติ
- `PROTECTED_FEATURES` (`lib/license-check.ts`) เป็น map hardcode แยก → ต้องเพิ่มเองถ้าจะใช้ `withLicenseCheck("AUDIT_MODE")`
- ไม่เพิ่ม feature ชื่ออื่นที่ไม่มีโค้ดรองรับ (กัน capability ปลอม)
- รายละเอียด: `../Micro-Business-Admin/docs/PRD-user-license-management.md` §15
