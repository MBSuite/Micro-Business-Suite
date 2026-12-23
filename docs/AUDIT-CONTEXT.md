# Audit Context — Core (Micro-Business-Suite) · 2026-12-21

> ใช้เป็นบริบทตั้งต้นเวลาสานงาน audit ต่อ (ห้ามเดา: ยืนยันสถานะล่าสุดด้วยการคลิกทุกครั้ง)

## ระบบ
- แอป: Core / Micro-Business-Suite (ศูนย์บัญชีกลาง) — repo `00-PRODUCTS/Micro-Business-Suite`
- URL: https://micro-business-suite.vercel.app
- สภาพแวดล้อม: deployed (Vercel + Neon) · ตรวจด้วย browser จริง · MODE: TESTER (ไม่แก้โค้ด)
- บัญชี: `admin@mbsuite.app` (superadmin) · Module QA owners · U01 ของ TEST-DATA-MASTER = 401 ยังไม่ seeded

## ขอบเขตที่ตรวจแล้ว
- **80/80 route** เปิดจริงครบ (นับจาก `app/**/page.tsx`) · ภาพ `screenshots/` 80 ภาพ
- รีเทสต์ซ้ำ 5 รอบเฉพาะหน้าที่มีปัญหา + หน้า legal/help · ภาพ `screenshots-retest/` … `screenshots-retest5/`
- Responsive 320/768/1440 (ไม่มี horizontal overflow) · Tab order 6 ครั้งแรก
- 3 หน้าที่สำคัญ: Terms `/terms` · Privacy `/privacy` · Help `/help`

## Findings (สถานะล่าสุด)
| ID | เรื่อง | สถานะ |
|---|---|---|
| CORE-21-01 | `/admin/groups`, `/admin/members` โหลดช้า | ✅ PASS (ช้า 2–6 วิ แต่ขึ้น) |
| CORE-21-02 | payments edit/print ค้าง | ✅ PASS ("ไม่พบข้อมูล") |
| CORE-21-03 | `/invoices/edit/19` หน้าว่าง | ✅ PASS ("ไม่พบใบแจ้งหนี้" + ลิงก์กลับ) |
| CORE-21-04 | expenses/inventory detail 404 ไม่มีลิงก์จากรายการ | ⚠️ ยืนยันได้เฉพาะ disposable DB: seed สินค้าแล้วคลิก edit จากรายการ → `/inventory/edit/2` แสดงฟอร์ม (aria-label ปุ่มแถว `3499617`) · **บน production 2026-12-23 ยังไม่มีแถวสินค้าให้คลิกและ `/inventory/edit/2` = 404** (ตรวจซ้ำโดย TESTER) |
| CORE-21-05 | Terms/Privacy/Help ไม่อยู่ใน sidebar | ✅ PASS (อยู่ใน sidebar มุมล่าง) |
| CORE-21-06 | เซสชันหลุดบ่อยระหว่างใช้งาน | 🟠 อธิบายได้ (พิสูจน์จากภายนอกแล้วบางส่วน): JWT อายุ 24 ชม. แน่นอน ไม่ต่ออายุเมื่อใช้งาน · logout ลบแค่ cookie ไม่มี server-side revoke · `NEXTAUTH_SECRET` rotate 2026-12-21 ทำให้ session เดิมทั้งหมดใช้ไม่ได้พร้อมกัน · ไม่สามารถพิสูจน์ "หลุดภายในไม่กี่นาที" ซ้ำได้ใน browser context เดียว (401 ที่เจอมาจาก context ที่ไม่มี token ที่ยังไม่หมดอายุ) |
| CORE-21-07 | `/help` ไม่มีฟอร์ม support ในหน้า มีแค่ mailto | ✅ ผ่านเต็ม (2026-12-23): TESTER กดส่งเองบน deployed สำเร็จ → **SUP-00005** ("ส่งข้อความแล้ว · เลขที่คำขอ SUP-00005") · ภาพ `screenshots-retest6/help-form-submitted.png` |

## ข้อมูลในระบบตอนตรวจ
- 2026-12-21: หลังรีเซ็ตตามคำสั่งเจ้าของ → companies 1 · users 1 (`admin@mbsuite.app`) · invoices 0 · journal 0 · module shops/users 0
- ชุดข้อมูลกลาง TEST-DATA-MASTER ถูก seed เฉพาะ disposable DB (`mbs_master_test`) ไม่ได้อยู่บน production

## CORE-21-06 (session หลุด) — สรุปสาเหตุ
- JWT อายุ **1 วัน** (`setExpirationTime("1d")`, `SESSION_MAX_AGE=86400`) ไม่มี sliding renewal
- **วัดจริง 2026-12-23:** cookie `session-token` ของ Core → `iat=now`, `exp=iat+86400` (เหลือ 23.99 ชม.ทันทีหลังล็อกอิน) และ **exp ไม่เปลี่ยนหลังเปิดหลายหน้า** = ไม่ต่ออายุตามการใช้งาน
- `NEXTAUTH_SECRET` ถูก **rotate 2026-12-21** → token เดิมทั้งหมดใช้ไม่ได้พร้อมกัน (ทำให้ดูเหมือนหลุดบ่อย)
- logout เรียก `POST /api/logout` (มี endpoint ฝั่ง server จริงใน `app/api/logout/route.ts`) แต่ endpoint ลบแค่ cookie — ไม่มี server-side token revoke
- ตรวจใน browser context เดียวหลังล็อกอินใหม่: ใช้งานต่อเนื่องได้ ไม่พบการหลุดภายในไม่กี่นาทีซ้ำ (401 ที่เจอก่อนหน้าเกิดใน context ที่ไม่มี token ที่ยังไม่หมดอายุ)
- ถ้ามีหลักฐานหลุดก่อน 24 ชม.หลังล็อกอินใหม่ ให้เก็บเวลา/หน้า/เครื่องเกิดเหตุแล้วแจ้งเป็นบั๊กแยก

## อัปเดตโดย DEV (2026-12-21)
- หน้า `/terms` `/privacy` `/legal` `/help` เปิดสาธารณะแล้ว (เดิม 307 ไป login) · sidebar มุมล่างมี 3 ลิงก์
- `/api/billing/checkout` + `/billing` ใช้งานบน deployed (webhook ตรวจลายเซ็นผ่าน)
- production Neon: apply migration consent/billing/unique ที่อนุมัติแล้ว พร้อม backup และ ledger

## ยังไม่ได้ตรวจ (ห้ามสรุปว่าผ่าน)

## ตรวจซ้ำโดย TESTER 2026-12-23 (คลิกหน้า deployed จริง)

> หลักฐาน: `01-DOCS/sitemap/Core/screenshots-retest6/` · ล็อกอิน `admin@mbsuite.app` (สำเร็จ) และทดสอบหน้า public ตอนไม่ได้ล็อกอิน
> หลักการ: ของที่ deploy ยังไม่เห็น = ยังไม่ผ่าน

| รายการ | ผลคลิกจริงวันนี้ |
|---|---|
| `/terms` `/privacy` `/legal` เปิดได้โดยไม่ต้องล็อกอิน | ✅ ยืนยัน (ตอนทดสอบเป็นสถานะไม่ได้ล็อกอิน) |
| Sidebar มี Terms/Privacy/Help | ✅ |
| `/help` มีฟอร์มส่งข้อความ support | ✅ **พบ (2026-12-23 เปิดหน้า `/help` ขณะล็อกอิน: มี `<form>`)** · TESTER ส่งจริงได้ **SUP-00005** · Dev ยืนยันบน deployed **SUP-00004** |
| `/inventory` แสดงแถวสินค้า + ลิงก์ edit | ⚠️ มีตารางแต่ไม่มีแถวสินค้าและไม่มีลิงก์ edit (production ว่าง) |
| `/inventory/edit/2` | ⛔ 404 บน production |
| `/admin/groups` `/admin/members` `/payments/edit/1` `/payments/print/1` `/invoices/edit/19` | ✅ ผ่านในรอบรีเทสต์ก่อนหน้า (2026-12-21) ยังไม่ regress ในงานนี้ |

**สรุป:** Dev แก้และยืนยันได้จริงเกือบทั้งหมด ยกเว้น `/help` support form ที่ยังไม่ปรากฏบน deployed และ CORE-21-04 ที่ยืนยันได้เฉพาะ DB ทดสอบ ไม่ใช่ production

## ยังไม่ได้ตรวจ (ห้ามสรุปว่าผ่าน)
Contrast ~~วัดค่าจริง~~ (วัดจริงแล้ว 2026-12-23 — ดูด้านล่าง) · screen reader · Core Web Vitals จากผู้ใช้จริง · zoom 200% · Safari/Edge/Firefox · modal/ฟอร์มทุกตัว · role อื่น (staff หลายบทบาท)

## ผลตัดสิน UX/UI
**ผ่านมีเงื่อนไข** (E เฉลี่ย 3.0) — เหลืองานหน้า detail และความเร็ว

## ไฟล์อ้างอิง
- `01-DOCS/sitemap/Core/Core-SITEMAP.md` (Site Map ละเอียด + findings + รีเทสต์ทุกรอบ)
- `01-DOCS/sitemap/Core/Core-UX-ACCEPTANCE-2026-12-21.md` (ตรวจรับตาม checklist)
- `01-DOCS/sitemap/Core/screenshots/`, `screenshots-retest*/`, `screenshots-responsive/`

## วัด Contrast จริง 2026-12-23 (deployed, canvas-normalized computed color)
- หน้าแรก `/`: **19 คู่** ต่ำกว่า AA · `/help`: **8 คู่** · `/inventory`: **17 คู่**
- ตัวอย่างที่เจอทุกหน้า: ป้ายหมวด sidebar (`SALES`, `OPERATIONS`, `MASTER DATA`, `REPORTS`, `ADMIN`) 12px สี `lab(48.0876 ...)` = **3.75:1** (ต้อง ≥4.5:1)
- ผลนี้ทำให้ข้อ "ยังไม่ได้ตรวจ contrast" ด้านบนปิดลง และเป็น finding ใหม่ที่ต้องแก้ (S2 ตาม WCAG 1.4.3)
