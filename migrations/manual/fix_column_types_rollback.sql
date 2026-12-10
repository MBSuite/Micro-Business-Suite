-- Rollback for migrations/manual/fix_column_types.sql and
-- migrations/manual/fix_column_types_date_timestamp.sql
--
-- คืนคอลัมน์เดิม (type + ค่าที่ถูก) จาก backup table จริงที่สร้างไว้ก่อนแตะอะไร:
--   expenses_bak_20261210, invoices_bak_20261210, payment_vouchers_bak_20261210
-- ไม่ใช่ "restore ทั้ง DB" (สำหรับ restore ทั้ง DB ใช้ pg_dump)
-- ไม่ใช้คำสั่ง destructive ของตัวเอง — rollback นี้คืนคอลัมน์จาก backup table เท่านั้น
-- ต้องรันหลัง fix migration (backup table ต้องมีอยู่)
-- backup table ถูกสร้างโดย CREATE TABLE ... AS TABLE ใน migrations/manual/fix_column_types.sql
--
-- หมายเหตุ: คืนชนิดด้วย format_type(atttypid, atttypmod) จาก pg_attribute
-- เพื่อรักษา typmod (เช่น varchar(50) ไม่กลายเป็น varchar)

DO $$
DECLARE
  r record;
  target_type text;
BEGIN
  FOR r IN
    SELECT 'expenses' AS tbl, 'expense_date' AS col, 'expenses_bak_20261210' AS bak
    UNION ALL SELECT 'invoices', 'created_at', 'invoices_bak_20261210'
    UNION ALL SELECT 'payment_vouchers', 'issue_date', 'payment_vouchers_bak_20261210'
  LOOP
    -- ถ้า backup table ยังไม่มี (fix migration ยังไม่รัน) ก็ไม่มีอะไรทำ
    IF EXISTS (SELECT 1 FROM information_schema.tables
               WHERE table_schema='public' AND table_name=r.bak) THEN
      -- 1) คืนชนิดเดิม (ข้อมูล type มาจาก backup table) — ใช้ format_type เพื่อรักษา typmod
      SELECT format_type(a.atttypid, a.atttypmod) INTO target_type
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname = r.bak
        AND a.attname = r.col
        AND a.attnum > 0
        AND NOT a.attisdropped;

      IF target_type IS NOT NULL THEN
        EXECUTE format('ALTER TABLE %I ALTER COLUMN %I TYPE %s USING %I::%s',
                       r.tbl, r.col, target_type, r.col, target_type);
      END IF;
      -- 2) คืนค่าจริงจาก backup table
      EXECUTE format('UPDATE %I e SET %I = b.%I FROM %I b WHERE b.id = e.id',
                     r.tbl, r.col, r.col, r.bak);
    END IF;
  END LOOP;
END $$;
