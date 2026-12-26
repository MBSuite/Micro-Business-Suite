# CORE Policy Inventory (Phase A) — Endpoint/UI/Code

> เอกสารนี้จัดทำเพื่อ Phase A (ปรับเอกสารให้ตรงนโยบาย CORE v1.0) เท่านั้น  
> **ไม่ใช่การแก้โค้ด/DB/Migration** · ตรวจจากโค้ดจริงวันที่ 2026-12-25

## นิยามคำศัพท์ (Canonical Terms)

| คำ | ความหมาย | ใครเป็นเจ้าของ | หมายเหตุ |
|---|---|---|---|
| `license_key` | License ของบริษัท/ลูกข่าย (payload+signature) | **MBA ออก/ต่อ/ระงับเท่านั้น** | CORE ทำได้เฉพาะ **verify/consume** เพื่อบังคับสิทธิ์การใช้งาน |
| `link_code` / Shop Affiliation Key | คีย์เชื่อมโยงชั่วคราว one-time สำหรับผูกโมดูลร้านค้าลูกข่ายเข้ากับ Core company | **CORE ออกให้** (ผ่าน bridge link flow) | **ไม่ใช่ license** ห้ามใช้แทน license |
| `shop_code` | รหัสร้านจากโมดูล (`mbs_*_shops.code` ตามนโยบาย; ปัจจุบัน implementation รับรูปแบบ R+6 และยังรับ legacy numeric company id บางจุด) | โมดูลต้นทาง/ระบบร้าน | identifier ของร้านในโมดูล |
| `company_id` (`companies.id`) | รหัสบริษัท/tenant ภายใน Core DB | Core data model | identifier ภายใน Core **ห้ามใช้ปนกับ `shop_code`** |
| `core_company_id` | `companies.id` ที่ร้านถูกผูกอยู่ | Core/module_links | ผลของการผูก link |

## Inventory

### (ก) ตรวจ/แสดงผล License (consume/verify only)

| ประเภท | จุด | พฤติกรรมปัจจุบัน | หมายเหตุเทียบนโยบาย |
|---|---|---|---|
| API | `POST /api/bridge/admin-license` (`app/api/bridge/admin-license/route.ts`) | รับ `VERIFY` เท่านั้น; `ISSUE/RENEW/REVOKE` -> `410 LICENSE_AUTHORITY_MBA` | สอดคล้อง “ไม่ออก license” |
| Lib | `lib/license.ts` | verify/parse/validate key (HMAC + Ed25519 verify) ไม่มี signing/create key | สอดคล้อง |
| Lib | `lib/license-check.ts` | wrapper verify + feature check | consume only |
| Lib | `lib/license-packages.ts` | tier/feature matrix | source ของ tier; ไม่ใช่ issuance |
| Lib | `lib/company-gate.ts` | อ่าน `companies.license_key` แล้ว verify เพื่อกำหนดสิทธิ์/quota | consume only แต่แตะข้อมูล license ใน DB |
| UI | `app/admin/customers/page.tsx` | แสดง/คัดลอก `license_key` (masked/เต็มใน modal) | แสดงผล ไม่ใช่การออก; ต้องทบทวนสิทธิ์การเปิดเผยตามนโยบาย |
| API | `app/api/admin/customers/route.ts` | อ่าน/สร้าง companies; คืน `license_key` ในข้อมูลลูกค้า | แสดง/บริหารข้อมูลบริษัท; ไม่ออก license key |
| Guard | `scripts/guard-no-license-signing.mjs` | กัน signing/license creation primitives ใน Core | สอดคล้อง |

### (ข) ผูกลูกข่าย / ออก Link Code (Shop Affiliation Key)

| ประเภท | จุด | พฤติกรรมปัจจุบัน | หมายเหตุเทียบนโยบาย |
|---|---|---|---|
| UI | `app/admin/bridge-link-management/page.tsx` | UI จัดการ link (list/revoke) | อยู่ขอบเขต Core affiliation |
| API | `POST /api/bridge/link/code` (`app/api/bridge/link/code/route.ts`) | ออก one-time link code (ผูก module + core_company_id) | ตรง “CORE ออกคีย์เชื่อมโยง” (ไม่ใช่ license) |
| API | `POST /api/bridge/link/claim` (`app/api/bridge/link/claim/route.ts`) | โมดูล claim code ด้วย shop_code/shop_name -> บันทึก `module_links` | ต้องใช้คำว่า link code ชัดเจน |
| API | `GET /api/bridge/link/status` (`app/api/bridge/link/status/route.ts`) | ตรวจสถานะ link | read/status |
| API | `GET /api/bridge/link/list` (`app/api/bridge/link/list/route.ts`) | list links | admin visibility |
| API | `POST /api/bridge/link/revoke` (`app/api/bridge/link/revoke/route.ts`) | revoke link | ควบคุมการผูก |
| Lib | `lib/module-links.ts` | bind/revoke/find link ใน `module_links`/`bridge_link_codes` | canonical binding logic ปัจจุบัน |
| Schema | `migrations/add_module_links.sql`, `scripts/CURRENT_SCHEMA_MASTER.sql` | ตาราง `bridge_link_codes`, `module_links` | เก็บ `shop_code` + `core_company_id` |

### (ค) Legacy / จุดที่รอปิดหรือทบทวน (Phase B+ หลังอนุมัติ)

| จุด | สถานะปัจจุบัน | ความเสี่ยง/เหตุผลต้องทบทวน |
|---|---|---|
| Legacy shared-token body tenant (`app/api/bridge/sync/route.ts`, `lib/bridge-auth.mjs`) | ปิดถาวร: ไม่มี opt-in flag; ต้องใช้ per-company credential หรือ `MBS_BRIDGE_TOKEN_MAP` | fail-closed เมื่อไม่มี tenant mapping |
| รับ numeric company id เป็น `shop_code` (`lib/module-link-validation.mjs`) | รองรับ legacy numeric company id หรือ R+6 | ปน `company_id` กับ `shop_code` |
| DB connection กว้าง (`lib/db.ts` ใช้ `POSTGRES_URL/DATABASE_URL` role เดียว) | ใช้ role เดียวทั่ว app | ยังไม่ใช่ read-only / shop-scope ตามนโยบายใหม่ |
| ไม่มี RLS/view กรองตาม `mbs_*_shops.code` ที่ผูก Core key | ไม่พบใน code/docs | ต้องออกแบบร่วม MBA (Phase B) |
| Admin UI แสดง/copy `license_key` | มีใน `app/admin/customers/page.tsx` | ต้องยืนยันนโยบายการเปิดเผย (ไม่ใช่การออก license) |

## ขอบเขตความรับผิดชอบ (ตามนโยบายใหม่ v1.0)

- **MBA:** ดูแลฐานข้อมูลกลาง (Neon/Docker) + sync online/offline + ออก/ต่อ/ระงับ license
- **CORE:** verify/consume license, ออก link code (shop affiliation key) สำหรับลูกข่ายในเครือ CORE, อ่านข้อมูลลูกข่ายเฉพาะที่ผูกคีย์กับ CORE (เป้าหมาย Phase B: DB-level read-only role + view/RLS โดย MBA)
- **CORE ไม่ทำ:** ออก license, แก้/ดูแล DB กลาง, sync DB, เข้าถึงร้าน standalone/ร้านนอกผูกคีย์

## Phase B code (เริ่ม 2026-12-25, ตามเงื่อนไข MBA)

- เพิ่ม `SHOP_RO_DATABASE_URL` (`.env.example`) + `lib/db-ro.ts` + `lib/linked-shops-ro.ts` + `GET /api/bridge/link/linked-shops-ro` (admin-only, อ่าน `core_linked_shops` view ผ่าน role RO; ไม่ fallback ไป DB หลัก)
- Cleanup legacy numeric `shop_code`: `normalizeShopCode`/`assertShopCode` รับเฉพาะ canonical `R+6` (ไม่รับ numeric company-id-as-shop-code) + อัปเดต test
- legacy shared-token path ที่รับ `company_id` จาก body ถูกถอดออก; ต้องใช้ per-company credential หรือ tenant mapping
- ไม่แตะ DB/migration/connection หลัก; ไม่ push

## หมายเหตุ

- รายงานนี้เป็น inventory สำหรับออกแบบ Phase B ต่อกับ MBA; ไม่ได้เปลี่ยน runtime behavior.
