-- MANUAL ONLY — ไม่อยู่ใน scripts/bootstrap-init-db.mjs FILES
-- ไฟล์คู่แฝดของ migrations/manual/fix_column_types.sql (conversion เดียวกัน:
-- expenses.expense_date, invoices.created_at, payment_vouchers.issue_date)
-- หากต้องการเพียงครั้งเดียว ให้ใช้ migrations/manual/fix_column_types.sql
-- ต้องไม่รันจนกว่าที่จะ:
--   1. node scripts/check-column-types.mjs ยืนยันชนิดปัจจุบัน (exit 0 = ตรงแล้ว)
--   2. ประเมินผลการแปลง (ค่าที่แปลงไม่ได้ / lock / dependent views)
--   3. อนุมัติ (owner) + pg_dump เป็น backup
-- ขั้นตอนรัน: node scripts/apply-column-type-fix.mjs
--   (ต้อง set MBS_ALLOW_COLUMN_TYPE_CHANGE=1 และพิมพ์ชื่อ DB ให้ยืนยัน)
-- ไม่มีการรันอตโนมัติ — ต้องรันมือหลังอนุมัติและ pg_dump แล้วเท่านั้น
-- ทุก ALTER ต้องมี: guard ชนิดคอลัมน์ -> CREATE TABLE ... AS TABLE (backup จริง) -> ALTER
-- Rollback: migrations/manual/fix_column_types_rollback.sql
SET lock_timeout = '5s';
SET statement_timeout = '120s';

DO $$
BEGIN
  -- 1) expenses.expense_date -> DATE (ต้องเป็น character varying/text ก่อน)
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='expenses' AND column_name='expense_date'
               AND data_type IN ('character varying','text')) THEN
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I AS TABLE %I',
                   'expenses_bak_20261210', 'expenses');
    EXECUTE 'ALTER TABLE expenses ALTER COLUMN expense_date TYPE DATE USING expense_date::date';
    RAISE NOTICE 'expenses.expense_date -> DATE (backup: expenses_bak_20261210)';
  ELSE
    RAISE NOTICE 'skip: expenses.expense_date ไม่ใช่ varchar แล้ว';
  END IF;

  -- 2) invoices.created_at -> TIMESTAMP (ต้องเป็น character varying/text ก่อน)
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='invoices' AND column_name='created_at'
               AND data_type IN ('character varying','text')) THEN
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I AS TABLE %I',
                   'invoices_bak_20261210', 'invoices');
    EXECUTE 'ALTER TABLE invoices ALTER COLUMN created_at TYPE TIMESTAMP USING created_at::timestamp';
    RAISE NOTICE 'invoices.created_at -> TIMESTAMP (backup: invoices_bak_20261210)';
  ELSE
    RAISE NOTICE 'skip: invoices.created_at ไม่ใช่ varchar แล้ว';
  END IF;

  -- 3) payment_vouchers.issue_date -> DATE (ต้องเป็น character varying/text ก่อน)
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='payment_vouchers' AND column_name='issue_date'
               AND data_type IN ('character varying','text')) THEN
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I AS TABLE %I',
                   'payment_vouchers_bak_20261210', 'payment_vouchers');
    EXECUTE 'ALTER TABLE payment_vouchers ALTER COLUMN issue_date TYPE DATE USING issue_date::date';
    RAISE NOTICE 'payment_vouchers.issue_date -> DATE (backup: payment_vouchers_bak_20261210)';
  ELSE
    RAISE NOTICE 'skip: payment_vouchers.issue_date ไม่ใช่ varchar แล้ว';
  END IF;
END $$;
