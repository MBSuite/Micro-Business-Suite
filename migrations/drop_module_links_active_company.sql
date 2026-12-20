-- drop_module_links_active_company.sql
-- Owner decision 2026-12-20: one Core company may have unlimited branches/shops
-- per module (each branch is billed separately by license). The old unique
-- index allowed only ONE active shop per company per module.
-- uq_module_links_active_shop still prevents duplicate links for the same shop.
DROP INDEX IF EXISTS uq_module_links_active_company;
