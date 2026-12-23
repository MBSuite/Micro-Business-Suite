-- ============================================================
-- Migration: align companies.business_type check with registration UI
-- Bug (2026-12-23): /register offers 7 business types
--   (general, retail, fnb, pharmacy, service, rental, hotel)
--   but companies_business_type_check allowed only 5
--   (general, retail, fnb, pharmacy, service).
--   Choosing Hotel or Rental made registration fail with:
--   new row for relation "companies" violates check constraint
--   "companies_business_type_check"
-- Fix: allow all 7 values that the UI and plugin-pack mapping support.
-- ============================================================

BEGIN;

ALTER TABLE companies DROP CONSTRAINT IF EXISTS companies_business_type_check;

ALTER TABLE companies ADD CONSTRAINT companies_business_type_check
  CHECK (business_type IN ('general','retail','fnb','pharmacy','service','rental','hotel'));

COMMIT;
