# license-cli (เก็บเป็นหลักฐาน — ยกเลิกแล้ว)

`scripts/issue-license.mjs` และ `scripts/issue-license-quick.mjs` ถูกย้ายมาที่นี่
เพราะ **ไม่อนุญาตให้ออก license จาก Core อีกต่อไป** ตามนโยบาย 2026-11-25
(`LICENSE_STANDARD.md` N1: MBA = Micro-Business-Admin คือ license authority เพียงผู้เดียว)

- Core ทำได้เฉพาะ **ตรวจสอบ/consume** license ที่ MBA ออกให้
- การออก/ต่อ/ระงับ license ทั้งหมดทำที่ Micro-Business-Admin
- endpoint ที่เคยใช้: `POST /api/admin/customers/[id]/license` และ `POST /api/bridge/admin-license`
  (action `ISSUE`/`RENEW`/`REVOKE`) ตอนนี้ตอบ `410 LICENSE_AUTHORITY_MBA`
- เก็บไฟล์ไว้เพื่ออ้างอิงรูปแบบ payload/key เดิมเท่านั้น — **ห้ามรันเพื่อออก key**
