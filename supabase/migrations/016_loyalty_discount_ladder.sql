-- THREE WAYS STUDIOS — 016_loyalty_discount_ladder.sql
--
-- Replace the interim 10% / 5% / 10% / 20% / 50% card with the approved
-- percentage ladder:
--
--   position 1 = 10%, 2 = 15%, 3 = 20%, 4 = 25%, 5 = 30%, then repeat.
--
-- Only the ladder helpers change. Everything that depends on them
-- (quote_cod_order, create_cod_order, get_customer_account_overview,
-- get_loyalty_membership_status, activate_loyalty_membership,
-- loyalty_program_preview, admin_customer_profile) resolves the percentage at
-- run time, so one replacement of these three IMMUTABLE helpers updates the
-- storefront quotation, the server-validated order total and every display.
--
-- The cycle itself is untouched: a position still counts only after its own
-- order is delivered AND its COD payment is confirmed, reservations still
-- block a second checkout, released positions cannot be double-claimed, and
-- the fifth completed position still wraps to position 1. Existing
-- loyalty_cycle_rewards rows keep their own quoted percent and status as
-- historical receipt data; they are never rewritten or re-priced by this
-- migration, and no customer, order, inventory or reward row is deleted.
--
-- Safe to re-run: all three helpers are CREATE OR REPLACE and no data
-- statement is issued against public.orders or auth.users.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.loyalty_cycle_rewards') IS NULL
     OR to_regclass('public.loyalty_memberships') IS NULL
     OR to_regprocedure('public.loyalty_position_percent(integer)') IS NULL
     OR to_regprocedure('public.loyalty_cycle_benefit(uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'Apply 015_loyalty_card_cycle.sql before 016_loyalty_discount_ladder.sql.';
  END IF;
END;
$$;

-- The cycle length stays five. ((abs_seq - 1) % 5) + 1 keeps the wrap, so
-- sequence 6 is position 1 (10%) again.
CREATE OR REPLACE FUNCTION public.loyalty_position_percent(p_position INTEGER)
RETURNS NUMERIC LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN p_position IS NULL OR p_position < 1 THEN 0
    WHEN p_position % 5 = 1 THEN 10
    WHEN p_position % 5 = 2 THEN 15
    WHEN p_position % 5 = 3 THEN 20
    WHEN p_position % 5 = 4 THEN 25
    ELSE 30
  END;
$$;

CREATE OR REPLACE FUNCTION public.loyalty_position_type(p_position INTEGER)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN p_position IS NULL OR p_position < 1 THEN NULL
    WHEN p_position % 5 = 1 THEN 'percent_10'
    WHEN p_position % 5 = 2 THEN 'percent_15'
    WHEN p_position % 5 = 3 THEN 'percent_20'
    WHEN p_position % 5 = 4 THEN 'percent_25'
    ELSE 'percent_30'
  END;
$$;

CREATE OR REPLACE FUNCTION public.loyalty_position_label(p_position INTEGER)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN p_position IS NULL OR p_position < 1 THEN NULL
    WHEN p_position % 5 = 1 THEN '10% off this order'
    WHEN p_position % 5 = 2 THEN '15% off this order'
    WHEN p_position % 5 = 3 THEN '20% off this order'
    WHEN p_position % 5 = 4 THEN '25% off this order'
    ELSE '30% off this order'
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
