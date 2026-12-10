# license-cli (DISABLED — หลักฐานเท่านั้น)

`scripts/issue-license.mjs` และ `scripts/issue-license-quick.mjs` ถูกย้ายมาที่นี่
และ **ถูกตัด logic การเซ็นออกทั้งหมด** (ไม่มี HMAC / secret / การประกอบ key)
เพราะ **ไม่อนุญาตให้ออก license จาก Core อีกต่อไป** ตามนโยบาย 2026-11-25
(`LICENSE_STANDARD.md` N1: MBA = Micro-Business-Admin คือ license authority เพียงผู้เดียว)

- Core ทำได้เฉพาะ **ตรวจสอบ/consume** license ที่ MBA ออกให้
- การออก/ต่อ/ระงับ license ทั้งหมดทำที่ Micro-Business-Admin
- endpoint ที่เคยใช้: `POST /api/admin/customers/[id]/license` และ `POST /api/bridge/admin-license`
  (action `ISSUE`/`RENEW`/`REVOKE`) ตอนนี้ตอบ `410 LICENSE_AUTHORITY_MBA`
- ทั้งสองไฟล์เป็น stub ที่ `throw` เสมอเมื่อถูกเรียก — เก็บไว้เป็นหลักฐานโครง CLI เดิมเท่านั้น
- guard `pnpm check:license-authority` สแกนทั้ง repo รวม `_archives/` — ห้ามนำ signing logic กลับมา
