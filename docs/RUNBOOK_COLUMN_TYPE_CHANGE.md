# RUNBOOK — การเปลี่ยนชนิดคอลัมน์ของ `expenses.expense_date`, `invoices.created_at`, `payment_vouchers.issue_date`

- งาน: TASK-DB-001 — แก้ `fix_column_types.sql` ให้ปลอดภัย (คอมเมนต์ความจริง + คู่ rollback)
- บทบาท: ขั้นตอนสำหรับการรัน **manual only** ไฟล์ใน `migrations/manual/` — ห้ามรันโดย `scripts/bootstrap-init-db.mjs`
- กฎ: ห้ามรัน SQL กับ DB ใด ๆ โดย agent นี้ — ขั้นตอนนี้ต้องรันโดย owner บนฐานข้อมูลเป้าหมายหลังอนุมัติ

## กฎความปลอดภัย (ก่อนจะรันอะไร)

- **ก่อนรันสคริปต์ที่เขียน DB ทุกครั้ง ให้รัน `pnpm db:target` เพื่อยืนยัน host/database เป้าหมายก่อน** (สคริปต์ write จะ abort เองถ้าเป้าหมายเป็น production; ต้องตั้ง `ALLOW_PROD_WRITE=1` + `CONFIRM_DB=<ชื่อ DB จริง>` เพื่อ override โดยเจตนาเท่านั้น)
- ไฟล์ใน `migrations/` (รวม `migrations/manual/`) ที่มีคำสั่ง `ALTER COLUMN <col> TYPE ...` ต้องมีทั้ง (1) guard `IF EXISTS` บน `information_schema.columns` และ (2) backup table `CREATE TABLE ... AS TABLE` ของตารางเดียวกัน โดยต้องอยู่ก่อน `ALTER COLUMN ... TYPE` ในไฟล์เดียวกัน — enforced โดย `tests/migration-safety.test.mjs` (`pnpm test`)
- ห้ามใช้ `DROP` / `TRUNCATE` / `DELETE` ในไฟล์ใน `migrations/` — หากต้อง destructive ต้องอยู่ในไฟล์ใหม่ที่ผ่าน review
- ตัวรันเดียวที่แตะไฟล์ใน `migrations/manual/` ที่แก้ชนิดคอลัมน์ได้ คือ `scripts/apply-column-type-fix.mjs` (gate: env `MBS_ALLOW_COLUMN_TYPE_CHANGE=1` + พิมพ์ชื่อ DB ยืนยัน + รัน `scripts/check-column-types.mjs` ก่อน/หลัง)

## ขั้นตอน (9 ข้อ)

1. **อนุมัติ** — owner อนุมัติการเปลี่ยนชนิดคอลัมน์ของ `expenses.expense_date` (varchar → date), `invoices.created_at` (varchar → timestamp without time zone) และ `payment_vouchers.issue_date` (varchar → date) ตาม `CORE_RULES.md` (ห้ามแก้ชนิดคอลัมน์ใน production โดยไม่ผ่านขั้นตรวจ)
2. **pg_dump backup** — `pg_dump -Fc <database> > backup_before_column_type_change.dump`
3. **backup table** — backup table จริงถูกสร้างโดย migration เอง (`expenses_bak_20261210`, `invoices_bak_20261210`, `payment_vouchers_bak_20261210`) ก่อน `ALTER` ทุกตาราง (ไฟล์: `migrations/manual/fix_column_types.sql`, `migrations/manual/fix_column_types_date_timestamp.sql`)
4. **lock_timeout** — migration ตั้ง `SET lock_timeout = '5s'` และ `SET statement_timeout = '120s'` (จำกัด lock/timeout ตอนแตะตารางเดิม)
5. **รัน** — `MBS_ALLOW_COLUMN_TYPE_CHANGE=1 node scripts/apply-column-type-fix.mjs` (ต้องพิมพ์ชื่อ DB ให้ยืนยัน; script จะรัน `check-column-types` ก่อน/หลัง และต้อง exit 0 หลัง)
6. **verify** — `node scripts/check-column-types.mjs` ต้อง exit 0 (3/3 คอลัมน์ตรง: `expenses.expense_date = date`, `invoices.created_at = timestamp without time zone`, `payment_vouchers.issue_date = date`)
7. **rollback plan** — ถ้าต้อง rollback (ไม่ใช่รัน `scripts/apply-column-type-fix.mjs`): รัน `migrations/manual/fix_column_types_rollback.sql` (คืนคอลัมน์เดิมจาก backup table จริง โดยใช้ `format_type(atttypid, atttypmod)` เพื่อรักษา typmod เช่น `varchar(50)` — ไม่ใช่ restore ทั้ง DB)
8. **บันทึกผล** — บันทึกผลการรันใน `Developer-Team/reports/TASK-DB-001-report.md` (commit hash, ผล `pnpm test`, grep ยืนยัน)
9. **แจ้งพี่ฆัง** — ส่งรายงานกลับ (commit hash + ผล pnpm test + grep ยืนยัน)

## ไฟล์ที่เกี่ยวข้อง

| ไฟล์ | บทบาท |
|---|---|
| `migrations/manual/fix_column_types.sql` | manual fix (คู่แฝดของ `fix_column_types_date_timestamp.sql`) — guard + backup table + ALTER ทั้ง 3 ตัว |
| `migrations/manual/fix_column_types_date_timestamp.sql` | manual fix (คู่แฝด — conversion เดียวกัน) |
| `migrations/manual/fix_column_types_rollback.sql` | rollback จาก backup table จริง |
| `scripts/apply-column-type-fix.mjs` | ตัวรันเดียวที่แตะไฟล์เหล่านี้ (gate `MBS_ALLOW_COLUMN_TYPE_CHANGE=1` + พิมพ์ชื่อ DB + check-column-types ก่อน/หลัง) |
| `tests/migration-safety.test.mjs` | สแกนทุกไฟล์ใน `migrations/` — fail ถ้า `ALTER COLUMN ... TYPE` ไม่มีทั้ง `CREATE TABLE` และ `IF EXISTS`, หรือ backup `CREATE TABLE ... AS TABLE` อยู่หลัง `ALTER` |
| `scripts/check-column-types.mjs` | check ชนิดคอลัมน์ target (อ่านอย่างเดียว, exit 0/1/2) |

## ข้อจำกัด

- ไฟล์ใน `migrations/manual/` ไม่ถูกรันโดย `scripts/bootstrap-init-db.mjs` และไม่มีใน `FILES` — bootstrap จะพิมพ์ warning ว่า "มี migration ที่ต้องรันมือ N ไฟล์"
- ห้ามรัน SQL กับ DB ใด ๆ ในงานนี้ (รวม local/prod) — ขั้นตอนนี้รันโดย owner เท่านั้น
