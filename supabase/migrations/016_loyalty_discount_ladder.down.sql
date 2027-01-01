-- THREE WAYS STUDIOS — 016_loyalty_discount_ladder.down.sql
--
-- Restores the interim 10% / 5% / 10% / 20% / 50% helpers from 015. This is a
-- display/quoting rollback only: loyalty_cycle_rewards rows, orders, customers
-- and payments are never rewritten, so an order that was already saved with a
-- 15% / 25% / 30% discount keeps its original receipt total.
--
-- Run this only to return the storefront to the previous ladder; it is not part
-- of the forward migration chain.

BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.loyalty_position_percent(integer)') IS NULL THEN
    RAISE EXCEPTION 'Nothing to roll back: the 015 helpers are not installed.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.loyalty_position_percent(p_position INTEGER)
RETURNS NUMERIC LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN p_position IS NULL OR p_position < 1 THEN 0
    WHEN p_position % 5 = 1 THEN 10
    WHEN p_position % 5 = 2 THEN 5
    WHEN p_position % 5 = 3 THEN 10
    WHEN p_position % 5 = 4 THEN 20
    ELSE 50
  END;
$$;

CREATE OR REPLACE FUNCTION public.loyalty_position_type(p_position INTEGER)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN p_position IS NULL OR p_position < 1 THEN NULL
    WHEN p_position % 5 = 1 THEN 'percent_10'
    WHEN p_position % 5 = 2 THEN 'percent_5'
    WHEN p_position % 5 = 3 THEN 'percent_10'
    WHEN p_position % 5 = 4 THEN 'percent_20'
    ELSE 'percent_50'
  END;
$$;

CREATE OR REPLACE FUNCTION public.loyalty_position_label(p_position INTEGER)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN p_position IS NULL OR p_position < 1 THEN NULL
    WHEN p_position % 5 = 1 THEN '10% off this order'
    WHEN p_position % 5 = 2 THEN '5% off this order'
    WHEN p_position % 5 = 3 THEN '10% off this order'
    WHEN p_position % 5 = 4 THEN '20% off this order'
    ELSE '50% off this order'
  END;
$$;

REVOKE ALL ON FUNCTION public.loyalty_position_percent(INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.loyalty_position_type(INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.loyalty_position_label(INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loyalty_position_percent(INTEGER) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.loyalty_position_type(INTEGER) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.loyalty_position_label(INTEGER) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
