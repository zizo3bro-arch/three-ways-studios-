-- 015 removes legacy reward objects and replaces the checkout/account RPCs.
-- There is no safe automatic down migration: dropping only the new cycle
-- tables/columns would leave those RPCs referencing objects that no longer
-- exist. Restore a verified pre-015 backup instead of running a partial rollback.
-- This guard deliberately fails before making any schema or data changes.
DO $$
BEGIN
  RAISE EXCEPTION '015_loyalty_card_cycle.down is intentionally disabled; restore a verified pre-015 backup instead.';
END;
$$;
