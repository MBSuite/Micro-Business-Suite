# Backlog (Micro Business Suite)

รายการงานค้างที่ตรวจสอบแล้วจริง (probe/grep จากโค้ดจริง ไม่ใช่การเดา) —
เรียงตามลำดับความสำคัญคร่าวๆ อัปเดตล่าสุด: 2026-12-16

> หมายเหตุ: เนื้อหานี้เป็นรายงานข้อเท็จจริง + แนวทางแนะนำ — เริ่มงานแต่ละรายการเมื่อพี่ (เจ้าของ) สั่งเท่านั้น
> **อัปเดต 2026-12-16:** พี่ฆังสั่งให้ทำต่อรายการ P1/P3/P4 ในรอบนี้และปิดงานแล้ว (ดูสถานะแต่ละข้อ); P2 (rebrand) ยังเลื่อนตามคำสั่งเดิม ไม่ได้เริ่มในรอบนี้ — ไฟล์นี้คือแหล่งหลักเพียงไฟล์เดียว (สำเนาใน repo MBSuite.Dev ถูกแทนที่ด้วยตัวชี้มาที่นี่แล้ว)

---

## 🆕 License: AUDIT tier + is_audit (2026-11-21)

**สถานะ:** PRD/Spec + SQL migration + โค้ด TS ใน Core เสร็จแล้ว — **ยังไม่ได้รัน migration บน production และยังไม่ได้ deploy**

- PRD/Spec (แอพ User & License Management): `../Micro-Business-Admin/docs/PRD-user-license-management.md`
- Migration (idempotent, additive): `migrations/mbs_core_add_audit_license.sql`
  - `companies.is_audit BOOLEAN NOT NULL DEFAULT FALSE` + partial index + COMMENT บน `plan_type`
  - ไม่มี CHECK constraint เดิมบน `plan_type` → ไม่ต้อง alter constraint
  - ลงทะเบียนใน `scripts/bootstrap-init-db.mjs` (`FILES`) แล้ว
- ✅ เสร็จแล้ว: `"AUDIT"` ใน `lib/license.ts` (type + `LICENSE_TYPES` + `is_audit?` + validation กัน `is_audit=true` บน tier อื่น) และ `lib/license-packages.ts` (tier matrix 5/2000 + `audit_mode` + `isAudit` flag) — ตรวจด้วย `tsc --noEmit` + 12 กรณี behavioral test ผ่าน
- ยังค้าง: ปรับ admin license route ให้บังคับ superadmin + เซ็ต `is_audit: true` ใน payload ตอนออก AUDIT (ตอนนี้ payload ยังไม่มี field นี้ → ต้องทำก่อนบังคับกฎ reverse `AUDIT ⇒ is_audit=true`), ออก subscription license ตอน signup ตรงผ่าน Bridge, หน้า UI ในแอพ admin
- หมายเหตุ `KNOWN_FEATURES`: มี `export const KNOWN_FEATURES` ใน `lib/license-packages.ts` (whitelist 7 ฟีเจอร์ รวม `audit_mode`) สำหรับฝั่ง Admin app; ~~`app/api/admin/customers/[id]/license/route.ts` derive รายการเอง~~ — **route นี้ถูกปิดแล้ว 2026-12-10** (ตอบ 410 `LICENSE_AUTHORITY_MBA`; การออก AUDIT license ทำที่ MBA) — whitelist ใหม่ไม่รวม `multi_company`/`api_access`/`custom_branding` ถ้า Admin app เปลี่ยนไป import ต้องขยายรายการด้วย
- **Production:** ต้อง backup + อนุมัติจากพี่ฆังก่อนรัน migration เสมอ (ดู `MODULE_MIGRATION_RUNBOOK.md`)

## ✅ Implemented (rounds 1-3, 2026-11-05)

- POS คิดเงินด่วน (`/pos`) + barcode scan + multi-payment + stock deduction
- วิเคราะห์ยอดขาย (`/reports/sales-analytics`)
- โปรโมชัน/ส่วนลด (`/promotions`) rules engine + apply ที่ POS
- CRM/สะสมคะแนน (`/crm`) + auto-accrual ที่ POS
- หลายสาขา (`/branches`) + branch selector ที่ POS
- F&B (`/fb`) ผังโต๊ะ/KOT/บิล
- เชื่อมต่อ E-commerce/Delivery (`/integrations/*`) + webhook import
- จัดการปลักอิน/Add-on (`/admin/plugins`) — installable packs
- Migrations: branches, product_variants, loyalty, promotions, branch_stock, fb_*, integration_connections
- MBSuite = Core (core:true) vs plugin modules (core:false) ใน module-registry

## ยังค้าง (Pending)

- inventory_variants: UI จัดการสี/ไซส์/ประเภท (มี migration แล้ว, scaffold page)
- employee_sales: ยอดขายรายพนักงาน (scaffold)
- offline_mode: sync offline (scaffold)
- P1–P4 ด้านล่าง (P1/P3/P4 ปิดงานแล้ว 16/12/2569; P2 rebrand ยังเลื่อนตามคำสั่งเดิม)

## P1 — Dashboard อ่านข้อมูลข้ามบริษัท (cross-company leak)

**สถานะ:** ✅ ปิดงานแล้ว 2026-12-16 (โค้ด scope ครบ + probe schema + sync integration test/harness ผ่านครบ)

**ข้อเท็จจริงปัจจุบัน (ตรวจโค้ดจริง 16/12/2569):**
- `app/page.tsx` `getDashboardData(companyId)` — ทุก query มี company filter แล้ว: `expenses`, `journal_entries` (3 queries), `invoices` (2 queries), `users` (Pending), `contacts` ล้วนมี `company_id = $n` จาก session company (`getUserCompanyId`)
- `app/actions/settings.ts` `getDashboardAlerts()` — `reminders` (`WHERE due_date >= NOW() AND status='pending' AND company_id = $1`) และ unpaid `invoices` (`company_id = $1`) มี scope แล้ว
- (บันทึกเดิม 21/11: queries ชุดนี้เคยไม่มี filter — ถูกแก้ไปแล้วก่อนรอบนี้ เหลือเพียง sync harness ตามที่ระบุไว้)

**จุดกำบังเดิม — ผล probe (read-only `information_schema`, 16/12/2569):**
- `company_id` มีอยู่จริงใน: `journal_entries`, `reminders`, `payment_vouchers`, `invoices`, `expenses`, `contacts`, `users`, `payments` → ไม่ต้อง migration เพิ่มสำหรับ P1
- `chart_of_accounts` **ไม่มี** `company_id` (ผังบัญชีกลาง) — ไม่รั่วข้ามบริษัทใน dashboard เพราะแถว `journal_entries` ที่นำมาบวก/แสดงถูกกรองด้วย `je.company_id` แล้ว subquery ฝั่ง accounts เป็นเพียงตัวกรองประเภทรายการเท่านั้น

**ที่ทำในรอบปิดงาน (16/12/2569):**
1. ยืนยันโค้ดทุก query ของ `getDashboardData()` + `getDashboardAlerts()` มี company scope (grep/read ครบ)
2. Static guards: `tests/tenant-scope-guards.test.mjs` (เคส P1 — รันใน `npm test`)
3. Integration test: เคส "dashboard does not disclose another company's records" ใน `tests/integration-security.test.mjs` (seed บริษัท B ที่มี invoice/expense/reminder ยอดเฉพาะตัว แล้วเปิด dashboard ด้วย session บริษัท A ต้องไม่เห็น พร้อม positive control ข้อมูล A ต้องแสดง) — ผ่านใน `npm run test:integration` (17/17 + 2/2, disposable DB)
4. Schema ของ harness (`tests/integration/schema.sql`) มี `company_id` ในตารางที่เกี่ยวครบแล้ว ไม่ต้องแก้

---

## P2 — เปลี่ยนโลโก้ + ชื่อแอพอย่างเป็นทางการ "Micro-Business-Suite"

**สถานะ:** ค้าง/เลื่อน (พี่สั่งปล่อยไปก่อน 2026-09-25 — ค่อยกลับมาแก้ภายหลัง) · ทบทวน 16/12/2569: ยังเลื่อนตามคำสั่งเดิม ไม่ได้เริ่มในรอบงาน P1/P3/P4

**Decision ที่พี่กำหนดไว้แล้ว:**
- โลโก้ทางการ = `public/Gemini_Generated_Image_myw1u2myw1u2myw1 (1).png`
- ขอบเขตชื่อ = ทุกจุดที่ user เห็น เท่านั้น (ไม่รวม code comment / docs/*)

**ข้อเท็จจริง (ตรวจสอบแล้ว):**
- ชื่อปัจจุบัน "Micro Business Suite" (มี space) ปรากฏ ~30 จุด user-visible:
  - หลัก: `app/layout.tsx:11` title, `components/Sidebar.tsx:128` + `:166`, `app/login/page.tsx:134`
  - Footer/copyright หน้า UI ~15 หน้า (vouchers, quotations, invoices, journals, inventory, contacts, receipts,
    expenses, accounting/reconciliation, settings, admin/members, admin/backup, admin/permissions, dashboard)
  - print: `app/invoices/preview/[id]/page.tsx` (brand + `/Untitled-10.png`), `app/page.tsx:413`
  - Google Drive: `app/actions/google-drive.ts` (Documents/Reports folder + sheet title), `app/actions/tax-reports.ts:212`
  - seed default: `lib/settings.ts:48` + `:65` (company_name "Micro Business Suite")
- `/Untitled-10.png` ใช้เฉพาะ invoice print; `Gemini_Generated_Image... (1).png` ยังไม่ถูกใช้ที่ไหน; ไม่มี favicon/icon

**แนวทางแนะนำ:**
1. copy โลโก้ → `app/icon.png` (favicon) + `public/logo.png` (path สะอาด) นำเข้า Sidebar/login/invoice print
2. แทนที่ทุกจุด user-visible ตามรายการด้านบนเป็น "Micro-Business-Suite"
3. เปลี่ยน Google Drive folder name ให้ใช้งานชื่อใหม่ (หมายเหตุ: folder เดิมที่สร้างไปแล้วจะไม่ slice — สร้างใหม่/rename ตามนโยบาย)
4. เปลี่ยน seed company_name เฉพาะค่า default ใหม่ (ข้อมูลบริษัทเดิมที่ insert ไปแล้วไม่ touch)

---

## P3 — IDOR หน้าอ่าน/แก้ invoices & expenses ตาม id

**สถานะ:** ✅ ปิดงานแล้ว 2026-12-16 (pages/actions มี company scope ครบ + ปิดรูที่เหลือใน actions + sync integration test/harness ผ่านครบ)

**สถานะปัจจุบันที่ตรวจยืนยันแล้ว (16/12/2569):**
- หน้าทั้ง 5 จุดมี scope แล้ว: `app/invoices/page.tsx` (list: `i.company_id = $1`), `app/invoices/edit/[id]/page.tsx`, `app/invoices/preview/[id]/page.tsx`, `app/invoices/wht50/[id]/page.tsx` (ทั้งหมด `i.id = $1 AND i.company_id = $2`) และ `app/expenses/[id]/wht53/page.tsx` (`e.id = $1 AND e.company_id = $2`) — ทุกหน้าเริ่มด้วย `auth()` → `getUserCompanyId()` ตาม pattern WS-3 #4
- `app/api/invoices/delete/route.ts`: ต้องเป็น admin (`canAccessAdmin`) + quota gate แล้ว delegate ให้ `deleteInvoice` ซึ่ง own-check บริษัทใน transaction ก่อนลบ
- Actions ฝั่ง invoices: `updateInvoice`/`deleteInvoice` own-check `company_id` ใน transaction ก่อนแก้/ลบทุกครั้ง; `markInvoiceAsPaid` own-check ก่อน UPDATE

**รูที่เหลือที่ปิดในรอบนี้ (16/12/2569):**
- `createPayment` (`app/actions/vouchers.ts`) เดิม SELECT + `UPDATE invoices SET status='paid'` ตาม `id` อย่างเดียวโดยไม่เช็คบริษัท → เพิ่ม own-check ใน transaction (ไม่ตรงบริษัท → rollback + "ไม่พบเอกสาร") และเติม `AND company_id` ใน UPDATE/SELECT (defense in depth)
- `getInvoiceItems` มี 2 สำเนา (`app/actions/vouchers.ts` คือตัวที่ barrel `@/app/actions` export ให้ `EditInvoiceClient` ใช้จริง และ `app/actions/invoices.ts`) — ทั้งคู่เดิมไม่มี auth/scope เลย → เพิ่ม session + own-check เหมือนกันทั้งสองไฟล์

**Harness ที่ sync ในรอบนี้:**
- เดิมมี integration test หน้า invoices/expenses ข้ามบริษัทอยู่แล้ว (`cross-company invoice and contact pages do not disclose records` — assert 404/ไม่รั่ว) ใช้งานได้ต่อเนื่อง
- เพิ่ม static guards `tests/tenant-scope-guards.test.mjs` (เคส P3/P4: pages scope, createPayment own-check, getInvoiceItems ทั้งสองไฟล์)
- แก้ harness drift เดิม 2 จุดที่ทำให้ชุด integration เขียวไม่ครบ: seed บริษัทในเทสต์ลบสมาชิกให้มี `trial_end` ที่ถูกต้องตาม quota gate ใหม่ และเทสต์ registration ให้ตรงพฤติกรรมปัจจุบัน (ผู้สมัคร = admin คนแรกของบริษัท + guard ห้ามลบ admin คนสุดท้ายตอบ 409)
- ผลรัน: `npm run test:integration` (disposable DB) **17/17 + 2/2 ผ่าน exit 0**

---

## P4 — หน้า vouchers list เชื่อม API ที่ไม่มีอยู่ (dead-end)

**สถานะ:** ✅ ปิดแล้วและยืนยันซ้ำ 16/12/2569 — `app/api/vouchers/route.ts` มีอยู่จริง (GET, ต้องมี session → 401 ถ้าไม่มี, กรอง `WHERE company_id = $1` จาก session company) และ `getPaymentVouchers` ใน actions ก็ scope แบบเดียวกัน; เพิ่ม integration test "cross-company vouchers API returns only own-company vouchers" ผ่านใน harness รอบ 16/12 (ดู P3 ด้านบน)

**ข้อเท็จจริง (ตรวจสอบแล้ว):**
- `app/vouchers/page.tsx:123` `fetch('/api/vouchers')`
- `app/api/**/route.ts` ไม่มี route `vouchers` (glob แล้ว)
- ผล: `res.ok === false` → `setLoading(false)`, `vouchers` คง `[]` → หน้าไม่โชว์รายการ

**แนวทางแนะนำ:**
- ตัวเลือก ก: สร้าง `app/api/vouchers/route.ts` (GET, session + company filter, ใช้ `getPaymentVouchers`)
- ตัวเลือก ข: refactor หน้าเป็น server component อ่านผ่าน action โดยตรง (ไม่มี API กลาง)

---

## สถานะงานที่ปิดไปแล้ว (context สำหรับการดูแลต่อ)

- commit `c2711ce` — `feat(gating): tenant-scope payment_vouchers and close company data leaks`
  (WS-3 #5): payment_vouchers.company_id + tax-reports/rd-api scope + aiAudit superadmin-gate +
  quota รวม vouchers + Google Drive export/Profit & Loss filter + harness 6/6
- commit `031c6ce` — `feat(gating): tenant-scope quotations and expenses to company` (WS-3 #4)
- 2026-12-16 — ปิด P1/P3/P4 รอบ sync: own-check ใน `createPayment` + `getInvoiceItems` (2 สำเนา), static guards `tests/tenant-scope-guards.test.mjs`, integration cases (vouchers API/dashboard ไม่รั่วข้ามบริษัท) และแก้ harness drift (member-delete seed ตาม quota gate, registration owner-admin + guard ลบ admin คนสุดท้าย 409) — หลักฐาน: `npm test` ผ่าน + `test:integration` 17/17 + 2/2 (ดู `docs/DECISIONS.md` หัวข้อ 2026-12-16)