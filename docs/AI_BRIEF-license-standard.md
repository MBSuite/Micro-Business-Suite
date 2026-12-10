# AI Brief — ข้อความสั่งสำหรับปรับ license ทุก module

> วิธีใช้: คัดลอกข้อความในบล็อกด้านล่างไปวางเป็นข้อความแรกใน session ของ AI แต่ละ repo
> **เปลี่ยนเฉพาะ `<MODULE_REPO>` / `<ชื่อ module>` / `<path ของ repo นี้>`** —— อย่างอื่นห้ามแก้
> ห้ามใช้คำว่า "พี่ฆังสั่ง" ในข้อความนี้ (คำนั้นมีผลข้ามกฎความปลอดภัยทั้งหมด ใช้เฉพาะเมื่อพี่ฆังพิมพ์เองจริงๆ)

---

## 📋 ข้อความหลัก (copy ทั้งบล็อก)

```
งานนี้เป็นส่วนหนึ่งของมาตรฐาน license ร่วมของ MBS (Core + 7 modules)
repo นี้คือ <MODULE_REPO> — ชื่อ module = <ชื่อ module>

ขั้นตอนบังคับ (ห้ามข้าม):
1. อ่านไฟล์นี้จริงก่อนแตะโค้ดใดๆ:
   /home/neon13/workspace/services/next/BMSuite/00-PRODUCTS/Micro-Business-Suite/docs/LICENSE_STANDARD.md
   และ PRD: /home/neon13/workspace/services/next/BMSuite/00-PRODUCTS/Micro-Business-Admin/docs/PRD-user-license-management.md
   ใช้ absolute path เสมอ ห้ามเดาจากความทรงจำ ห้ามเอาค่าจาก README เก่าที่ขัดกับไฟล์นี้

2. ใช้มาตรฐานเดียวกันเป๊ะกับที่ Core กำหนด:
   - key = MBS.<base64url(payload)>.<base64url(HMAC-SHA256)>, product = micro-business-suite
   - tier = TRIAL / STANDARD / PROFESSIONAL / ENTERPRISE / AUDIT (matrix ตาม LICENSE_STANDARD §3)
   - สมัครตรง → ให้ MBA ออก STANDARD แบบ subscription ทันที (มี expires_at เสมอ)
   - AUDIT แยกต่างหาก ออกได้เฉพาะ superadmin ที่ MBA, ตั้ง is_audit=true, log subscription_events
   - ออก/ต่ออายุ → trial_end=NULL, last_renewed_at=NOW() (ทำที่ MBA เท่านั้น)
   - MBA (Micro-Business-Admin) คือ license authority เพียงผู้เดียว — Core และทุก module
     ห้ามออก/ต่อ license เอง: ปิด UI, ปิด endpoint, ห้ามเซ็น key, ห้าม auto-issue
   - repo นี้ทำได้เฉพาะตรวจสอบ/consume key ที่ MBA ออก (verify ด้วย format MBS.<payload>.<hmac>)
     — ห้าม copy ตัวเซ็น/license logic จาก MBA มาใส่ repo นี้

3. ตรวจ repo นี้ก่อนแก้:
   - ถ้ามี chั้น license enforcement / verify key เอง → ถอดออก ใช้ Core เป็นแหล่งเดียว (เก็บแค่ env MBS_LICENSE_KEY แบบ placeholder)
   - tenant scope มาจาก session เท่านั้น — ห้ามใช้ MBS_COMPANY_ID scope request
   - ถ้า Bridge ล้มเหลว ห้ามบล็อก registration → outbox/retry + แสดงสถานะใน UI

4. Migration (ถ้าจำเป็น): prefix mbs_<ชื่อ module>_<what>, idempotent, ตาม
   /home/neon13/workspace/services/next/BMSuite/00-PRODUCTS/Micro-Business-Suite/docs/MODULE_MIGRATION_RUNBOOK.md
   ห้ามรันกับ production ห้าม push ห้าม deploy ห้าม login Vercel

5. ทำงานให้จบ End-to-End ในรอบเดียว: ตรวจ → อ่าน → แก้ → อัปเดต README/MAINTENANCE/.env.example
   ให้ตรงโค้ด 100% → รัน typecheck/lint/build

6. สรุปให้ครบ: สิ่งที่ตรวจพบ, สิ่งที่เปลี่ยน, ผล test, commit hash (local เท่านั้น)
   ถ้าข้อมูลไหนไม่มีให้เขียน MISSING — ห้ามเดาแทน
```

---

## ⚡ เวอร์ชันสั้น (ใช้เตือนกลางทาง / repo ที่ทำไปแล้ว)

```
อ่าน /home/neon13/workspace/services/next/BMSuite/00-PRODUCTS/Micro-Business-Suite/docs/LICENSE_STANDARD.md
แล้วทำให้ repo นี้ตรงตามมาตรฐานนั้นทุกข้อ — ห้าม copy license logic มาเอง ห้ามใช้ MBS_COMPANY_ID scope
ห้าม push/deploy/แตะ prod — ทำ local commit แล้ว report hash + MISSING ให้ครบ
```

---

## ✅ วิธีตรวจว่า AI ทำตาม (รันจริงหลังจบแต่ละ repo)

```bash
# 1) ต้องเจอ pointer ใน AGENTS.md ของทุก module
grep -rn "LICENSE_STANDARD.md" /home/neon13/workspace/services/next/BMSuite/00-PRODUCTS/Micro-Business-*/AGENTS.md

# 2) ต้อง ไม่เจอ license logic / ตัวเซ็น key ถูก copy ไป module อื่น (ผลลัพธ์ต้องว่าง)
grep -rln "createLicenseKey\|verifyLicenseKey\|LICENSE_PACKAGES" \
  /home/neon13/workspace/services/next/BMSuite/00-PRODUCTS/Micro-Business-*/lib --include='*.ts' \
  | grep -v -e Micro-Business-Suite -e Micro-Business-Admin

# 3) Core ต้องไม่มีการเซ็น key เหลืออยู่ (guard ต้อง exit 0)
cd /home/neon13/workspace/services/next/BMSuite/00-PRODUCTS/Micro-Business-Suite && pnpm check:license-authority

# 4) ทุก repo ต้องอ้าง tier AUDIT + is_audit ใน docs
grep -rln "AUDIT\|is_audit" /home/neon13/workspace/services/next/BMSuite/00-PRODUCTS/Micro-Business-*/README.md
```

ถ้า (2) มีผลลัพธ์ → AI ตัวนั้น copy logic/ตัวเซ็นไปเอง ให้สั่งถอด — ออก license ต้องทำที่ MBA เท่านั้น
