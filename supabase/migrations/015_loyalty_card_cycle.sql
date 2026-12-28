-- THREE WAYS STUDIOS — 015_loyalty_card_cycle.sql
--
-- Replace every legacy loyalty reward with the approved percentage-only card:
--   position 1 = 10%, 2 = 5%, 3 = 10%, 4 = 20%, 5 = 50%, then repeat.
-- A position is complete only when its own order is delivered AND its COD
-- payment is confirmed. The popup/account registration reward is position 1,
-- not an additional discount. EMAIL10 remains a separate newsletter rule and
-- never stacks with a card reward.
--
-- This migration removes the old Free-Pair helper functions and archives the
-- old reward tables/order fields before removing the public schema. Existing
-- orders, totals, inventory, customers, payment records and archived legacy rows
-- are retained. Old loyalty rows do not feed the new cycle; new progress is
-- derived only from loyalty_cycle_rewards. Legacy RPC signatures remain only as
-- adapters; their retired Free-Pair flag is never honored.
-- Safe to re-run: archived objects are left intact and new objects are
-- created/replaced without deleting new cycle progress.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.orders') IS NULL
     OR to_regprocedure('public.is_admin()') IS NULL
     OR to_regprocedure('public.studio_shipping_cost(numeric)') IS NULL THEN
    RAISE EXCEPTION 'Apply the base checkout migrations before 015_loyalty_card_cycle.sql.';
  END IF;
END;
$$;

-- Remove triggers and functions which still reference the retired reward model.
-- Function dependencies are not needed by PostgreSQL for these PL/pgSQL bodies;
-- all storefront functions are replaced below before commit.
DO $$
BEGIN
  IF to_regclass('public.loyalty_program_versions') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_audit_loyalty_version ON public.loyalty_program_versions;
  END IF;
  IF to_regclass('public.loyalty_rewards') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_loyalty_rewards_updated_at ON public.loyalty_rewards;
  END IF;
END;
$$;
DROP TRIGGER IF EXISTS trg_sync_loyalty_order_completion ON public.orders;
DROP TRIGGER IF EXISTS trg_loyalty_membership_on_auth_user ON auth.users;
DROP TRIGGER IF EXISTS trg_loyalty_membership_on_admin_promotion ON public.admin_users;

-- Drop the SQL wrapper before the four-argument implementation it calls.
DROP FUNCTION IF EXISTS public.quote_cod_order(JSONB, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.quote_cod_order(JSONB, TEXT, TEXT, BOOLEAN);
DROP FUNCTION IF EXISTS public.create_cod_order_core(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT,BOOLEAN);
DROP FUNCTION IF EXISTS public.create_cod_order_core(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT,UUID);
DROP FUNCTION IF EXISTS public.create_cod_order(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT);
DROP FUNCTION IF EXISTS public.create_cod_order(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT,TEXT);
DROP FUNCTION IF EXISTS public.create_cod_order(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT,TEXT,UUID);
DROP FUNCTION IF EXISTS public.create_cod_order(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT,TEXT,UUID,BOOLEAN);
DROP FUNCTION IF EXISTS public.track_order(TEXT,TEXT);
DROP FUNCTION IF EXISTS public.get_order_confirmation(TEXT,TEXT);
DROP FUNCTION IF EXISTS public.get_customer_account_overview();
DROP FUNCTION IF EXISTS public.admin_customer_profile(UUID);
DROP FUNCTION IF EXISTS public.admin_update_order_status(UUID,TEXT);
DROP FUNCTION IF EXISTS public.admin_confirm_order_payment(UUID);
DROP FUNCTION IF EXISTS public.admin_update_order_payment(UUID,TEXT);
DROP FUNCTION IF EXISTS public.sync_loyalty_order_completion();
DROP FUNCTION IF EXISTS public.order_tracking_stage(TEXT);

DROP FUNCTION IF EXISTS public.loyalty_checkout_benefits(UUID,TEXT,JSONB);
-- loyalty_next_order_seq is a SQL function that calls the two counters below.
-- Drop that dependent wrapper first on PostgreSQL versions which enforce
-- SQL-function dependencies (the production database is PostgreSQL 17).
DROP FUNCTION IF EXISTS public.loyalty_next_order_seq(UUID);
DROP FUNCTION IF EXISTS public.loyalty_qualifying_count(UUID);
DROP FUNCTION IF EXISTS public.loyalty_in_flight_count(UUID);
DROP FUNCTION IF EXISTS public.loyalty_is_pants(TEXT,TEXT,TEXT);
DROP FUNCTION IF EXISTS public.loyalty_reward_type_for_seq(INTEGER);
DROP FUNCTION IF EXISTS public.loyalty_reward_label(TEXT);
DROP FUNCTION IF EXISTS public.loyalty_percent_for_seq(INTEGER);
DROP FUNCTION IF EXISTS public.loyalty_slot_taken(UUID,INTEGER);
DROP FUNCTION IF EXISTS public.loyalty_program_preview();
DROP FUNCTION IF EXISTS public.admin_update_loyalty_program(NUMERIC,NUMERIC,TIMESTAMPTZ,TEXT);
DROP FUNCTION IF EXISTS public.admin_loyalty_program_history(INTEGER);
DROP FUNCTION IF EXISTS public.audit_loyalty_version();
DROP FUNCTION IF EXISTS public.loyalty_membership_for(UUID,TEXT);
DROP FUNCTION IF EXISTS public.loyalty_membership_completed_count(UUID);
DROP FUNCTION IF EXISTS public.loyalty_position_percent(INTEGER);
DROP FUNCTION IF EXISTS public.loyalty_position_type(INTEGER);
DROP FUNCTION IF EXISTS public.loyalty_position_label(INTEGER);
DROP FUNCTION IF EXISTS public.activate_loyalty_membership(TEXT);
DROP FUNCTION IF EXISTS public.get_loyalty_membership_status(TEXT);
DROP FUNCTION IF EXISTS public.loyalty_membership_on_auth_user();

-- New cycle fields and explicit COD payment state. Existing discount and
-- sequence columns are retained: they are historical receipt data, and the
-- model marker below prevents old rewards from being read as new cycle rows.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS loyalty_model TEXT,
  ADD COLUMN IF NOT EXISTS loyalty_seq INTEGER,
  ADD COLUMN IF NOT EXISTS loyalty_discount_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS loyalty_discount_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_status TEXT,
  ADD COLUMN IF NOT EXISTS payment_collected_at TIMESTAMPTZ;

-- Preserve the old records before removing their public schema. Renaming a
-- table keeps its rows, constraints and audit history; it does not import those
-- rows into the new cycle. The archive names also make the upgrade auditable.
DO $$
BEGIN
  IF to_regclass('public.loyalty_rewards') IS NOT NULL THEN
    IF to_regclass('public.legacy_loyalty_rewards_015') IS NOT NULL THEN
      RAISE EXCEPTION 'Legacy reward archive already exists; resolve it before applying 015.';
    END IF;
    EXECUTE 'DROP POLICY IF EXISTS "Customers read own loyalty rewards" ON public.loyalty_rewards';
    EXECUTE 'DROP POLICY IF EXISTS "Admins manage loyalty rewards" ON public.loyalty_rewards';
    EXECUTE 'ALTER TABLE public.loyalty_rewards RENAME TO legacy_loyalty_rewards_015';
    EXECUTE 'ALTER TABLE public.legacy_loyalty_rewards_015 ENABLE ROW LEVEL SECURITY';
    EXECUTE 'REVOKE ALL ON TABLE public.legacy_loyalty_rewards_015 FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT SELECT ON TABLE public.legacy_loyalty_rewards_015 TO service_role';
  END IF;
  IF to_regclass('public.loyalty_reward_redemptions') IS NOT NULL THEN
    IF to_regclass('public.legacy_loyalty_reward_redemptions_015') IS NOT NULL THEN
      RAISE EXCEPTION 'Legacy redemption archive already exists; resolve it before applying 015.';
    END IF;
    EXECUTE 'DROP POLICY IF EXISTS "Admins manage loyalty redemptions" ON public.loyalty_reward_redemptions';
    EXECUTE 'ALTER TABLE public.loyalty_reward_redemptions RENAME TO legacy_loyalty_reward_redemptions_015';
    EXECUTE 'ALTER TABLE public.legacy_loyalty_reward_redemptions_015 ENABLE ROW LEVEL SECURITY';
    EXECUTE 'REVOKE ALL ON TABLE public.legacy_loyalty_reward_redemptions_015 FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT SELECT ON TABLE public.legacy_loyalty_reward_redemptions_015 TO service_role';
  END IF;
  IF to_regclass('public.loyalty_program_versions') IS NOT NULL THEN
    IF to_regclass('public.legacy_loyalty_program_versions_015') IS NOT NULL THEN
      RAISE EXCEPTION 'Legacy programme archive already exists; resolve it before applying 015.';
    END IF;
    EXECUTE 'DROP POLICY IF EXISTS "Admins read loyalty versions" ON public.loyalty_program_versions';
    EXECUTE 'ALTER TABLE public.loyalty_program_versions RENAME TO legacy_loyalty_program_versions_015';
    EXECUTE 'ALTER TABLE public.legacy_loyalty_program_versions_015 ENABLE ROW LEVEL SECURITY';
    EXECUTE 'REVOKE ALL ON TABLE public.legacy_loyalty_program_versions_015 FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT SELECT ON TABLE public.legacy_loyalty_program_versions_015 TO service_role';
  END IF;
END;
$$;

-- Copy every Free-Pair-only order value before dropping those columns. to_jsonb
-- makes this safe for both the full legacy schema and a partially installed
-- schema where only some of the optional columns exist.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='orders'
      AND column_name IN (
        'loyalty_free_reward_amount','loyalty_free_reward_product_id',
        'loyalty_free_reward_variant_id','loyalty_free_reward_product_name',
        'loyalty_milestone_redeemed','loyalty_skipped'
      )
  ) THEN
    CREATE TABLE IF NOT EXISTS public.legacy_order_loyalty_015 (
      order_id UUID PRIMARY KEY,
      loyalty_free_reward_amount NUMERIC(10,2),
      loyalty_free_reward_product_id UUID,
      loyalty_free_reward_variant_id UUID,
      loyalty_free_reward_product_name TEXT,
      loyalty_milestone_redeemed INTEGER,
      loyalty_skipped BOOLEAN
    );
    ALTER TABLE public.legacy_order_loyalty_015 ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.legacy_order_loyalty_015 FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.legacy_order_loyalty_015 TO service_role;
    EXECUTE $archive$
      INSERT INTO public.legacy_order_loyalty_015 (
        order_id, loyalty_free_reward_amount, loyalty_free_reward_product_id,
        loyalty_free_reward_variant_id, loyalty_free_reward_product_name,
        loyalty_milestone_redeemed, loyalty_skipped
      )
      SELECT o.id,
        (to_jsonb(o)->>'loyalty_free_reward_amount')::NUMERIC,
        (to_jsonb(o)->>'loyalty_free_reward_product_id')::UUID,
        (to_jsonb(o)->>'loyalty_free_reward_variant_id')::UUID,
        to_jsonb(o)->>'loyalty_free_reward_product_name',
        (to_jsonb(o)->>'loyalty_milestone_redeemed')::INTEGER,
        (to_jsonb(o)->>'loyalty_skipped')::BOOLEAN
      FROM public.orders o
      ON CONFLICT (order_id) DO NOTHING
    $archive$;
    -- A pre-015 reward is history, never a new cycle reservation. New cycle
    -- rows already carry loyalty_model='cycle' and are not changed here.
    EXECUTE $legacy$
      UPDATE public.orders o SET loyalty_model='legacy'
      WHERE o.loyalty_model IS NULL AND (
        o.loyalty_seq IS NOT NULL
        OR COALESCE((to_jsonb(o)->>'loyalty_free_reward_amount')::NUMERIC,0) > 0
        OR (to_jsonb(o)->>'loyalty_milestone_redeemed')::INTEGER IS NOT NULL
        OR COALESCE((to_jsonb(o)->>'loyalty_skipped')::BOOLEAN,FALSE)
      )
    $legacy$;
  END IF;
END;
$$;

-- Also cover partially upgraded schemas that have a sequence but no Free-Pair
-- columns. This is intentionally limited to rows not already marked as cycle.
UPDATE public.orders SET loyalty_model='legacy'
WHERE loyalty_model IS NULL AND loyalty_seq IS NOT NULL;

-- Remove the obsolete public order fields only after their values are archived.
-- Total amounts and all other historical order fields are intentionally retained.
ALTER TABLE public.orders
  DROP COLUMN IF EXISTS loyalty_free_reward_amount,
  DROP COLUMN IF EXISTS loyalty_free_reward_product_id,
  DROP COLUMN IF EXISTS loyalty_free_reward_variant_id,
  DROP COLUMN IF EXISTS loyalty_free_reward_product_name,
  DROP COLUMN IF EXISTS loyalty_milestone_redeemed,
  DROP COLUMN IF EXISTS loyalty_skipped;

-- Do not infer that an old COD order was paid merely because it was delivered.
-- Staff must explicitly confirm payment before that order can enter the new cycle.
UPDATE public.orders SET payment_status = 'pending'
WHERE payment_status IS NULL;

ALTER TABLE public.orders ALTER COLUMN payment_status SET DEFAULT 'pending';
ALTER TABLE public.orders ALTER COLUMN payment_status SET NOT NULL;
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_payment_status_check;
ALTER TABLE public.orders ADD CONSTRAINT orders_payment_status_check
  CHECK (payment_status IN ('pending','unpaid','confirmed','collected','paid','refunded'));
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE public.orders ADD CONSTRAINT orders_status_check
  CHECK (status IN ('pending','confirmed','processing','ready','shipped','delivered','cancelled','refused'));

-- One membership per normalized email and, when applicable, one per auth user.
CREATE TABLE IF NOT EXISTS public.loyalty_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  auth_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  activated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  source TEXT NOT NULL DEFAULT 'popup'
    CHECK (source IN ('popup','account','backfill','import')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_loyalty_memberships_email_lower
  ON public.loyalty_memberships(LOWER(email));
CREATE UNIQUE INDEX IF NOT EXISTS uq_loyalty_memberships_auth_user
  ON public.loyalty_memberships(auth_user_id) WHERE auth_user_id IS NOT NULL;
DROP TRIGGER IF EXISTS trg_loyalty_memberships_updated_at ON public.loyalty_memberships;
CREATE TRIGGER trg_loyalty_memberships_updated_at
  BEFORE UPDATE ON public.loyalty_memberships
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
ALTER TABLE public.loyalty_memberships ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.loyalty_memberships FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.loyalty_memberships TO service_role;

-- One active reservation/redeemed row per order and per membership position.
-- Released rows remain as an audit trail but do not block a reused position.
CREATE TABLE IF NOT EXISTS public.loyalty_cycle_rewards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  membership_id UUID NOT NULL REFERENCES public.loyalty_memberships(id) ON DELETE CASCADE,
  order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  abs_seq INTEGER NOT NULL CHECK (abs_seq >= 1),
  cycle_position INTEGER NOT NULL CHECK (cycle_position BETWEEN 1 AND 5),
  percent NUMERIC(5,2) NOT NULL CHECK (percent > 0 AND percent <= 100),
  discount_amount NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  status TEXT NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved','redeemed','released')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_loyalty_cycle_rewards_member
  ON public.loyalty_cycle_rewards(membership_id, abs_seq DESC);
CREATE INDEX IF NOT EXISTS idx_loyalty_cycle_rewards_order
  ON public.loyalty_cycle_rewards(order_id) WHERE order_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_loyalty_cycle_active_seq
  ON public.loyalty_cycle_rewards(membership_id, abs_seq) WHERE status <> 'released';
CREATE UNIQUE INDEX IF NOT EXISTS uq_loyalty_cycle_active_order
  ON public.loyalty_cycle_rewards(order_id) WHERE order_id IS NOT NULL AND status <> 'released';
DROP TRIGGER IF EXISTS trg_loyalty_cycle_rewards_updated_at ON public.loyalty_cycle_rewards;
CREATE TRIGGER trg_loyalty_cycle_rewards_updated_at
  BEFORE UPDATE ON public.loyalty_cycle_rewards
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
ALTER TABLE public.loyalty_cycle_rewards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.loyalty_cycle_rewards FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.loyalty_cycle_rewards TO service_role;

-- Fixed ladder helpers. Position is always 1..5; absolute sequence wraps with
-- ((abs_seq - 1) % 5) + 1, so sequence 6 is position 1 again.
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

-- Membership lookup is deliberately restricted. A guest can use only a
-- guest-created card; an auth-linked card requires the matching account session.
CREATE OR REPLACE FUNCTION public.loyalty_membership_for(p_uid UUID, p_email TEXT)
RETURNS TABLE (membership_id UUID, membership_email TEXT, membership_auth_user_id UUID)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, auth, pg_temp AS $$
DECLARE
  v_auth_email TEXT;
  v_email TEXT := LOWER(BTRIM(COALESCE(p_email, '')));
  v_id UUID;
  v_membership_email TEXT;
  v_auth UUID;
BEGIN
  IF p_uid IS NOT NULL AND NOT public.is_admin() THEN
    SELECT LOWER(BTRIM(u.email)) INTO v_auth_email
    FROM auth.users u WHERE u.id = p_uid AND u.deleted_at IS NULL;
    IF v_auth_email IS NULL OR v_auth_email <> v_email THEN
      RETURN QUERY SELECT NULL::UUID, NULL::TEXT, NULL::UUID;
      RETURN;
    END IF;
    SELECT m.id, m.email, m.auth_user_id INTO v_id, v_membership_email, v_auth
    FROM public.loyalty_memberships m
    WHERE (m.auth_user_id = p_uid OR m.email = v_auth_email)
      AND (m.auth_user_id IS NULL OR m.auth_user_id = p_uid)
    ORDER BY (m.auth_user_id = p_uid) DESC, m.activated_at ASC
    LIMIT 1;
  ELSIF p_uid IS NULL THEN
    SELECT m.id, m.email, m.auth_user_id INTO v_id, v_membership_email, v_auth
    FROM public.loyalty_memberships m
    WHERE m.email = v_email AND m.auth_user_id IS NULL
    ORDER BY m.activated_at ASC LIMIT 1;
  ELSE
    -- Admin checkout is staff-only and may use the named customer's card.
    SELECT m.id, m.email, m.auth_user_id INTO v_id, v_membership_email, v_auth
    FROM public.loyalty_memberships m WHERE m.email = v_email
    ORDER BY m.activated_at ASC LIMIT 1;
  END IF;
  RETURN QUERY SELECT v_id, v_membership_email, v_auth;
END;
$$;
REVOKE ALL ON FUNCTION public.loyalty_membership_for(UUID,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.loyalty_membership_for(UUID,TEXT) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.loyalty_membership_for(UUID,TEXT) TO service_role;

-- Only redeemed rows whose own order is delivered and paid count. This makes
-- duplicate delivery/payment updates idempotent and excludes old loyalty rows.
CREATE OR REPLACE FUNCTION public.loyalty_membership_completed_count(p_membership_id UUID)
RETURNS INTEGER LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN p_membership_id IS NULL THEN 0 ELSE (
    SELECT COUNT(DISTINCT r.id)::INTEGER
    FROM public.loyalty_cycle_rewards r
    JOIN public.orders o ON o.id = r.order_id
    WHERE r.membership_id = p_membership_id
      AND r.status = 'redeemed'
      AND o.status = 'delivered'
      AND o.payment_status IN ('confirmed','collected','paid')
  ) END;
$$;
REVOKE ALL ON FUNCTION public.loyalty_membership_completed_count(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.loyalty_membership_completed_count(UUID) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.loyalty_membership_completed_count(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.loyalty_cycle_slot_taken(p_membership_id UUID, p_abs_seq INTEGER)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN p_membership_id IS NULL OR p_abs_seq IS NULL THEN FALSE ELSE EXISTS (
    SELECT 1 FROM public.loyalty_cycle_rewards r
    WHERE r.membership_id = p_membership_id AND r.abs_seq = p_abs_seq AND r.status <> 'released'
  ) END;
$$;
REVOKE ALL ON FUNCTION public.loyalty_cycle_slot_taken(UUID,INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.loyalty_cycle_slot_taken(UUID,INTEGER) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.loyalty_cycle_slot_taken(UUID,INTEGER) TO service_role;

-- Shared by quote and order creation so the displayed and saved reward cannot
-- diverge. The browser supplies no reward or price.
CREATE OR REPLACE FUNCTION public.loyalty_cycle_benefit(p_uid UUID, p_email TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, auth, pg_temp AS $$
DECLARE
  v_id UUID;
  v_email TEXT;
  v_auth UUID;
  v_completed INTEGER;
  v_abs INTEGER := 1;
  v_position INTEGER;
  v_reserved BOOLEAN := FALSE;
  v_taken BOOLEAN := FALSE;
BEGIN
  SELECT * INTO v_id, v_email, v_auth FROM public.loyalty_membership_for(p_uid, p_email);
  IF v_id IS NULL THEN
    RETURN jsonb_build_object(
      'membership_id', NULL, 'completed', 0, 'abs_seq', NULL,
      'cycle_position', NULL, 'percent', 0, 'taken', FALSE,
      'next_reward_available', FALSE, 'reward_type', NULL
    );
  END IF;
  v_completed := public.loyalty_membership_completed_count(v_id);
  -- A reserved order holds its own position while it is in flight. In
  -- particular, reversing payment on a delivered order must not skip to the
  -- next position: the blocked position is reported as unavailable again.
  v_abs := NULL;
  SELECT r.abs_seq INTO v_abs
  FROM public.loyalty_cycle_rewards r
  WHERE r.membership_id=v_id AND r.status='reserved'
  ORDER BY r.abs_seq ASC LIMIT 1;
  IF v_abs IS NOT NULL THEN
    v_reserved := TRUE;
  ELSE
    -- Keep the candidate contiguous with completed orders. If cancellation or
    -- a refund leaves a later active row at that candidate, report it as taken
    -- rather than skipping ahead: progress and the displayed position must
    -- never disagree or issue two rewards for one position.
    v_abs := v_completed + 1;
  END IF;
  v_position := ((v_abs - 1) % 5) + 1;
  v_taken := v_reserved OR public.loyalty_cycle_slot_taken(v_id, v_abs);
  RETURN jsonb_build_object(
    'membership_id', v_id, 'completed', v_completed, 'abs_seq', v_abs,
    'cycle_position', v_position, 'percent', public.loyalty_position_percent(v_position),
    'taken', v_taken, 'reserved', v_reserved,
    'next_reward_available', NOT v_taken,
    'reward_type', CASE WHEN NOT v_taken THEN public.loyalty_position_type(v_position) ELSE NULL END
  );
END;
$$;
REVOKE ALL ON FUNCTION public.loyalty_cycle_benefit(UUID,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.loyalty_cycle_benefit(UUID,TEXT) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.loyalty_cycle_benefit(UUID,TEXT) TO service_role;

-- Popup/account activation. It never inserts a newsletter subscriber and never
-- creates a second reward. Existing auth-linked cards cannot be claimed by a guest.
CREATE OR REPLACE FUNCTION public.activate_loyalty_membership(p_email TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth, pg_temp AS $$
DECLARE
  v_email TEXT := LOWER(BTRIM(COALESCE(p_email, '')));
  v_uid UUID := auth.uid();
  v_auth_email TEXT;
  v_id UUID;
  v_auth UUID;
  v_customer_id UUID;
  v_customer_auth UUID;
  v_existing BOOLEAN := FALSE;
  v_benefit JSONB;
  v_completed INTEGER;
  v_position INTEGER;
  v_available BOOLEAN;
BEGIN
  IF v_email !~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$' THEN
    RAISE EXCEPTION 'Enter a valid email address.';
  END IF;
  IF v_uid IS NOT NULL AND public.is_admin() THEN v_uid := NULL; END IF;
  IF v_uid IS NOT NULL THEN
    SELECT LOWER(BTRIM(u.email)) INTO v_auth_email
    FROM auth.users u WHERE u.id = v_uid AND u.deleted_at IS NULL;
    IF v_auth_email IS NULL OR v_auth_email <> v_email THEN
      RAISE EXCEPTION 'Sign in with the email address for this loyalty card.';
    END IF;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('tws-membership:' || v_email, 0));
  IF v_uid IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('tws-membership-auth:' || v_uid::TEXT, 0));
  END IF;

  -- Prefer the auth-owned row when an account changes its email.
  IF v_uid IS NOT NULL THEN
    SELECT m.id, m.auth_user_id INTO v_id, v_auth
    FROM public.loyalty_memberships m WHERE m.auth_user_id = v_uid LIMIT 1;
  END IF;
  IF v_id IS NULL THEN
    SELECT m.id, m.auth_user_id INTO v_id, v_auth
    FROM public.loyalty_memberships m WHERE m.email = v_email LIMIT 1;
  END IF;
  IF v_id IS NOT NULL THEN
    v_existing := TRUE;
    IF v_uid IS NULL AND v_auth IS NOT NULL THEN
      RAISE EXCEPTION 'Sign in to use the loyalty card for this email.';
    END IF;
    IF v_uid IS NOT NULL THEN
      IF v_auth IS NOT NULL AND v_auth <> v_uid THEN
        RAISE EXCEPTION 'The loyalty card for this email belongs to another account.';
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.loyalty_memberships other
        WHERE other.email = v_email AND other.id <> v_id
      ) THEN
        RAISE EXCEPTION 'This email already belongs to a different loyalty card.';
      END IF;
      UPDATE public.loyalty_memberships
      SET email = v_email, auth_user_id = v_uid, updated_at = NOW()
      WHERE id = v_id;
    END IF;
  ELSE
    IF v_uid IS NULL THEN
      IF EXISTS (
        SELECT 1 FROM auth.users u
        WHERE LOWER(BTRIM(u.email)) = v_email AND u.deleted_at IS NULL
      ) THEN
        RAISE EXCEPTION 'Sign in to activate this account’s loyalty card.';
      END IF;
      SELECT c.auth_user_id INTO v_customer_auth FROM public.customers c
      WHERE LOWER(BTRIM(c.email)) = v_email LIMIT 1;
      IF v_customer_auth IS NOT NULL THEN
        RAISE EXCEPTION 'Sign in to activate this account’s loyalty card.';
      END IF;
    END IF;
    INSERT INTO public.loyalty_memberships(email, auth_user_id, source)
    VALUES (v_email, v_uid, CASE WHEN v_uid IS NULL THEN 'popup' ELSE 'account' END)
    RETURNING id INTO v_id;
  END IF;

  -- Preserve an existing mixed-case customer row rather than duplicating it.
  SELECT c.id, c.auth_user_id INTO v_customer_id, v_customer_auth
  FROM public.customers c WHERE LOWER(BTRIM(c.email)) = v_email LIMIT 1;
  IF v_customer_id IS NULL THEN
    INSERT INTO public.customers(auth_user_id, full_name, email, phone, governorate, city, address)
    VALUES (v_uid, '', v_email, '', '', '', '')
    RETURNING id INTO v_customer_id;
  ELSE
    IF v_customer_auth IS NOT NULL AND v_uid IS NOT NULL AND v_customer_auth <> v_uid THEN
      RAISE EXCEPTION 'This customer profile belongs to another account.';
    END IF;
    UPDATE public.customers SET
      auth_user_id = CASE WHEN v_uid IS NOT NULL THEN COALESCE(auth_user_id, v_uid) ELSE auth_user_id END,
      updated_at = NOW()
    WHERE id = v_customer_id;
  END IF;

  v_benefit := public.loyalty_cycle_benefit(v_uid, v_email);
  v_completed := COALESCE((v_benefit->>'completed')::INTEGER, 0);
  v_position := NULLIF(v_benefit->>'cycle_position', '')::INTEGER;
  v_available := COALESCE((v_benefit->>'next_reward_available')::BOOLEAN, FALSE);
  RETURN jsonb_build_object(
    'activated', TRUE, 'already_active', v_existing, 'email', v_email,
    'membership_id', v_id, 'first_order_reward_percent', 10,
    'first_order_reward_unlocked', (v_completed = 0 AND v_position = 1 AND v_available),
    'completed_orders', v_completed, 'next_position', v_position,
    'next_position_percent', public.loyalty_position_percent(v_position),
    'next_reward_available', v_available
  );
END;
$$;
REVOKE ALL ON FUNCTION public.activate_loyalty_membership(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.activate_loyalty_membership(TEXT) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_loyalty_membership_status(p_email TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, auth, pg_temp AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_auth_email TEXT;
  v_id UUID;
  v_benefit JSONB;
  v_completed INTEGER;
  v_position INTEGER;
  v_available BOOLEAN;
BEGIN
  IF v_uid IS NULL OR public.is_admin() THEN RAISE EXCEPTION 'Authentication required to check loyalty membership.'; END IF;
  SELECT LOWER(BTRIM(u.email)) INTO v_auth_email FROM auth.users u WHERE u.id = v_uid AND u.deleted_at IS NULL;
  IF v_auth_email IS NULL THEN RAISE EXCEPTION 'Account not found.'; END IF;
  IF NULLIF(BTRIM(COALESCE(p_email, '')), '') IS NOT NULL AND LOWER(BTRIM(p_email)) <> v_auth_email THEN
    RAISE EXCEPTION 'This loyalty card belongs to a different account.';
  END IF;
  SELECT m.id INTO v_id FROM public.loyalty_memberships m
  WHERE m.auth_user_id=v_uid OR (m.auth_user_id IS NULL AND m.email=v_auth_email)
  ORDER BY (m.auth_user_id=v_uid) DESC LIMIT 1;
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('active', FALSE, 'email', v_auth_email, 'eligible', TRUE,
      'first_order_reward_percent', 10, 'first_order_reward_unlocked', FALSE);
  END IF;
  v_benefit := public.loyalty_cycle_benefit(v_uid,v_auth_email);
  v_completed := COALESCE((v_benefit->>'completed')::INTEGER,0);
  v_position := NULLIF(v_benefit->>'cycle_position','')::INTEGER;
  v_available := COALESCE((v_benefit->>'next_reward_available')::BOOLEAN,FALSE);
  RETURN jsonb_build_object(
    'active', TRUE, 'eligible', FALSE, 'email', v_auth_email, 'membership_id', v_id,
    'completed_orders', v_completed, 'progress_in_cycle', MOD(v_completed, 5),
    'next_position', v_position, 'next_reward_type', public.loyalty_position_type(v_position),
    'next_reward_percent', public.loyalty_position_percent(v_position),
    'next_reward_available', v_available, 'first_order_reward_percent', 10,
    'first_order_reward_unlocked', (v_completed=0 AND v_position=1 AND v_available)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_loyalty_membership_status(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_loyalty_membership_status(TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_loyalty_membership_status(TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.loyalty_membership_on_auth_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth, pg_temp AS $$
DECLARE
  v_email TEXT;
  v_by_auth UUID;
  v_by_email UUID;
  v_other UUID;
BEGIN
  IF NEW.deleted_at IS NOT NULL OR NEW.email IS NULL THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.admin_users a WHERE a.id = NEW.id) THEN RETURN NEW; END IF;
  v_email := LOWER(BTRIM(NEW.email));
  IF v_email = '' THEN RETURN NEW; END IF;
  BEGIN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('tws-membership-auth:' || NEW.id::TEXT, 0));
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('tws-membership:' || v_email, 0));
    SELECT m.id INTO v_by_auth FROM public.loyalty_memberships m WHERE m.auth_user_id = NEW.id;
    SELECT m.id, m.auth_user_id INTO v_by_email, v_other FROM public.loyalty_memberships m WHERE m.email = v_email;
    IF v_by_email IS NOT NULL AND v_other IS NOT NULL AND v_other <> NEW.id THEN
      RAISE EXCEPTION 'The loyalty card for this email belongs to another account.';
    END IF;
    IF v_by_auth IS NOT NULL THEN
      IF v_by_email IS NOT NULL AND v_by_email <> v_by_auth THEN
        RAISE EXCEPTION 'The account already has a different loyalty membership.';
      END IF;
      UPDATE public.loyalty_memberships
      SET email = v_email, auth_user_id = NEW.id, updated_at = NOW()
      WHERE id = v_by_auth;
    ELSIF v_by_email IS NOT NULL THEN
      UPDATE public.loyalty_memberships
      SET auth_user_id = NEW.id, updated_at = NOW() WHERE id = v_by_email;
    ELSE
      INSERT INTO public.loyalty_memberships(email, auth_user_id, source)
      VALUES (v_email, NEW.id, 'account');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Loyalty membership sync skipped for auth user %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.loyalty_membership_on_auth_user() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_loyalty_membership_on_auth_user ON auth.users;
CREATE TRIGGER trg_loyalty_membership_on_auth_user
  AFTER INSERT OR UPDATE OF email ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.loyalty_membership_on_auth_user();

UPDATE public.loyalty_memberships m
SET auth_user_id = u.id, email = LOWER(BTRIM(u.email)), updated_at = NOW()
FROM auth.users u
WHERE u.deleted_at IS NULL AND u.email IS NOT NULL AND BTRIM(u.email) <> ''
  AND NOT EXISTS (SELECT 1 FROM public.admin_users a WHERE a.id = u.id)
  AND (m.auth_user_id = u.id OR (m.auth_user_id IS NULL AND m.email = LOWER(BTRIM(u.email))));

INSERT INTO public.loyalty_memberships(email, auth_user_id, source)
SELECT LOWER(BTRIM(u.email)), u.id, 'backfill'
FROM auth.users u
WHERE u.deleted_at IS NULL AND u.email IS NOT NULL AND BTRIM(u.email) <> ''
  AND NOT EXISTS (SELECT 1 FROM public.admin_users a WHERE a.id = u.id)
  AND NOT EXISTS (
    SELECT 1 FROM public.loyalty_memberships m
    WHERE m.auth_user_id = u.id OR m.email = LOWER(BTRIM(u.email))
  )
ON CONFLICT DO NOTHING;

-- Authoritative quote. EMAIL10 is evaluated independently but a card reward
-- wins outright; the two percentage rewards never stack.
CREATE OR REPLACE FUNCTION public.quote_cod_order(p_items JSONB, p_email TEXT DEFAULT NULL, p_promo_code TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth, pg_temp AS $$
DECLARE
  v_item JSONB;
  v_variant RECORD;
  v_qty INTEGER;
  v_subtotal NUMERIC(10,2) := 0;
  v_line_total NUMERIC(10,2);
  v_items_out JSONB := '[]'::jsonb;
  v_stock_errors JSONB := '[]'::jsonb;
  v_valid BOOLEAN := TRUE;
  v_primary_image TEXT;
  v_email TEXT := LOWER(BTRIM(COALESCE(p_email, '')));
  v_benefit JSONB;
  v_membership_id UUID;
  v_completed INTEGER := 0;
  v_abs_seq INTEGER;
  v_position INTEGER;
  v_taken BOOLEAN := FALSE;
  v_percent NUMERIC(5,2) := 0;
  v_reward_type TEXT;
  v_loyalty_amount NUMERIC(10,2) := 0;
  v_email_submitted BOOLEAN := FALSE;
  v_email_already_used BOOLEAN := FALSE;
  v_email_rule public.discount_rules%ROWTYPE;
  v_email_discount_percent NUMERIC(5,2) := 0;
  v_email_discount_amount NUMERIC(10,2) := 0;
  v_email_eligible BOOLEAN := FALSE;
  v_clean_promo TEXT := UPPER(BTRIM(COALESCE(p_promo_code, '')));
  v_promo_rule public.discount_rules%ROWTYPE;
  v_promo_discount_percent NUMERIC(5,2) := 0;
  v_promo_discount_amount NUMERIC(10,2) := 0;
  v_promo_error TEXT;
  v_discount_total NUMERIC(10,2) := 0;
  v_shipping NUMERIC(10,2) := 0;
  v_final_total NUMERIC(10,2) := 0;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object(
      'valid', FALSE, 'stock_errors', jsonb_build_array('Your shopping bag is empty.'),
      'items', '[]'::jsonb, 'subtotal', 0, 'shipping_cost', 0,
      'email_discount_applied', FALSE, 'email_discount_percent', 0, 'email_discount_amount', 0,
      'email_discount_eligible', FALSE, 'email_discount_already_used', FALSE,
      'loyalty_discount_eligible', FALSE, 'loyalty_discount_applied', FALSE,
      'loyalty_discount_percent', 0, 'loyalty_discount_amount', 0,
      'loyalty_reward_type', NULL, 'loyalty_order_seq', NULL, 'loyalty_order_in_cycle', NULL,
      'loyalty_membership_active', FALSE, 'loyalty_completed_orders', 0,
      'loyalty_next_reward_available', FALSE, 'loyalty_first_order_reward', FALSE,
      'both_discounts_eligible', FALSE, 'promo_code_applied', NULL,
      'promo_discount_percent', 0, 'promo_discount_amount', 0, 'promo_error', NULL,
      'discount_total', 0, 'final_total', 0
    );
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := COALESCE((v_item->>'quantity')::INTEGER, 0);
    IF v_qty <= 0 THEN
      v_valid := FALSE;
      v_stock_errors := v_stock_errors || jsonb_build_array('Invalid item quantity.');
      CONTINUE;
    END IF;
    SELECT pv.id AS variant_id, pv.product_id, pv.color_name, pv.color_hex, pv.size_name,
           pv.stock_quantity, pv.is_active, p.name AS product_name, p.slug AS product_slug,
           p.price, p.original_price, p.is_published
    INTO v_variant
    FROM public.product_variants pv JOIN public.products p ON p.id = pv.product_id
    WHERE pv.id = (v_item->>'variant_id')::UUID;
    IF NOT FOUND OR v_variant.is_published = FALSE OR v_variant.is_active = FALSE THEN
      v_valid := FALSE;
      v_stock_errors := v_stock_errors || jsonb_build_array('One or more selected items are no longer available.');
      CONTINUE;
    END IF;
    IF v_variant.stock_quantity < v_qty THEN
      v_valid := FALSE;
      IF v_variant.stock_quantity = 0 THEN
        v_stock_errors := v_stock_errors || jsonb_build_array(format('%s (%s / %s) is currently out of stock.', v_variant.product_name, v_variant.color_name, v_variant.size_name));
      ELSE
        v_stock_errors := v_stock_errors || jsonb_build_array(format('Only %s left for %s (%s / %s).', v_variant.stock_quantity, v_variant.product_name, v_variant.color_name, v_variant.size_name));
      END IF;
    END IF;
    SELECT url INTO v_primary_image FROM public.product_images
    WHERE product_id = v_variant.product_id
    ORDER BY (color_name IS NOT DISTINCT FROM v_variant.color_name) DESC, is_primary DESC, display_order ASC LIMIT 1;
    v_line_total := ROUND(v_variant.price * v_qty, 2);
    v_subtotal := v_subtotal + v_line_total;
    v_items_out := v_items_out || jsonb_build_object(
      'variant_id', v_variant.variant_id, 'product_id', v_variant.product_id,
      'product_name', v_variant.product_name, 'product_slug', v_variant.product_slug,
      'product_image', v_primary_image, 'color_name', v_variant.color_name,
      'color_hex', v_variant.color_hex, 'size_name', v_variant.size_name,
      'unit_price', v_variant.price, 'quantity', v_qty,
      'available_stock', v_variant.stock_quantity, 'line_total', v_line_total
    );
  END LOOP;

  v_benefit := public.loyalty_cycle_benefit(auth.uid(), v_email);
  v_membership_id := NULLIF(v_benefit->>'membership_id', '')::UUID;
  v_completed := COALESCE((v_benefit->>'completed')::INTEGER, 0);
  v_abs_seq := NULLIF(v_benefit->>'abs_seq', '')::INTEGER;
  v_position := NULLIF(v_benefit->>'cycle_position', '')::INTEGER;
  v_taken := COALESCE((v_benefit->>'taken')::BOOLEAN, FALSE);
  -- A parallel checkout is an ordinary order: it cannot claim or display the
  -- position already held by another in-flight/completed reward row.
  IF v_taken THEN
    v_abs_seq := NULL;
    v_position := NULL;
    v_percent := 0;
    v_reward_type := NULL;
  END IF;
  IF v_membership_id IS NOT NULL AND v_subtotal > 0 AND v_valid AND NOT v_taken THEN
    v_percent := public.loyalty_position_percent(v_position);
    v_reward_type := public.loyalty_position_type(v_position);
    v_loyalty_amount := ROUND(v_subtotal * (v_percent / 100.0), 2);
  END IF;

  v_email_submitted := v_email <> '' AND EXISTS (
    SELECT 1 FROM public.newsletter_subscribers ns WHERE LOWER(BTRIM(ns.email)) = v_email
  );
  -- EMAIL10 is one-time per normalized email, including a later cancellation
  -- or refund. The usage ledger also covers historical rows whose receipt
  -- amount was later corrected, while the order column covers older installs.
  v_email_already_used := v_email <> '' AND (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE LOWER(BTRIM(o.customer_email)) = v_email AND o.email_discount_amount > 0
    ) OR EXISTS (
      SELECT 1 FROM public.discount_usage du
      JOIN public.discount_rules dr ON dr.id = du.discount_rule_id
      WHERE LOWER(BTRIM(du.customer_email)) = v_email
        AND dr.rule_type = 'email_auto'
    )
  );
  IF v_email_submitted AND NOT v_email_already_used AND v_subtotal > 0 THEN
    SELECT * INTO v_email_rule FROM public.discount_rules
    WHERE rule_type = 'email_auto' AND is_active = TRUE
      AND (starts_at IS NULL OR starts_at <= NOW()) AND (ends_at IS NULL OR ends_at >= NOW())
      AND (max_uses IS NULL OR uses_count < max_uses) AND v_subtotal >= min_order_amount
    ORDER BY discount_percent DESC, id LIMIT 1;
    v_email_eligible := FOUND;
    IF v_email_eligible AND v_loyalty_amount = 0 THEN
      v_email_discount_percent := v_email_rule.discount_percent;
      v_email_discount_amount := ROUND(v_subtotal * (v_email_discount_percent / 100.0), 2);
    END IF;
  END IF;

  IF v_clean_promo <> '' THEN
    SELECT * INTO v_promo_rule FROM public.discount_rules
    WHERE rule_type = 'promo_code' AND UPPER(code) = v_clean_promo LIMIT 1;
    IF NOT FOUND OR v_promo_rule.is_active = FALSE THEN
      v_promo_error := 'Invalid or inactive promo code.';
    ELSIF v_promo_rule.starts_at IS NOT NULL AND v_promo_rule.starts_at > NOW() THEN
      v_promo_error := 'This promo code is not active yet.';
    ELSIF v_promo_rule.ends_at IS NOT NULL AND v_promo_rule.ends_at < NOW() THEN
      v_promo_error := 'This promo code has expired.';
    ELSIF v_promo_rule.max_uses IS NOT NULL AND v_promo_rule.uses_count >= v_promo_rule.max_uses THEN
      v_promo_error := 'This promo code has reached its usage limit.';
    ELSIF v_subtotal < v_promo_rule.min_order_amount THEN
      v_promo_error := format('Minimum order of EGP %s required for this code.', v_promo_rule.min_order_amount);
    ELSE
      v_promo_discount_percent := v_promo_rule.discount_percent;
      v_promo_discount_amount := ROUND(GREATEST(v_subtotal - v_loyalty_amount - v_email_discount_amount, 0) * (v_promo_discount_percent / 100.0), 2);
    END IF;
  END IF;

  v_discount_total := LEAST(v_subtotal, ROUND(v_loyalty_amount + v_email_discount_amount + v_promo_discount_amount, 2));
  v_shipping := public.studio_shipping_cost(v_subtotal);
  v_final_total := GREATEST(0, ROUND(v_subtotal - v_discount_total + v_shipping, 2));
  RETURN jsonb_build_object(
    'valid', v_valid, 'stock_errors', v_stock_errors, 'items', v_items_out,
    'subtotal', v_subtotal, 'shipping_cost', v_shipping,
    'email_discount_applied', v_email_discount_amount > 0,
    'email_discount_percent', v_email_discount_percent, 'email_discount_amount', v_email_discount_amount,
    'email_discount_eligible', v_email_eligible,
    'email_discount_already_used', (v_email_submitted AND v_email_already_used),
    'loyalty_discount_eligible', (v_membership_id IS NOT NULL AND NOT v_taken),
    'loyalty_discount_applied', v_loyalty_amount > 0,
    'loyalty_discount_percent', v_percent, 'loyalty_discount_amount', v_loyalty_amount,
    'loyalty_reward_type', v_reward_type, 'loyalty_order_seq', v_abs_seq,
    'loyalty_order_in_cycle', v_position, 'loyalty_membership_active', v_membership_id IS NOT NULL,
    'loyalty_completed_orders', v_completed,
    'loyalty_next_reward_available', (v_membership_id IS NOT NULL AND NOT v_taken),
    'loyalty_first_order_reward', (v_membership_id IS NOT NULL AND v_completed = 0 AND NOT v_taken),
    'both_discounts_eligible', (v_loyalty_amount > 0 AND v_email_eligible),
    'promo_code_applied', CASE WHEN v_promo_discount_amount > 0 THEN v_promo_rule.code ELSE NULL END,
    'promo_discount_percent', v_promo_discount_percent, 'promo_discount_amount', v_promo_discount_amount,
    'promo_error', v_promo_error, 'discount_total', v_discount_total, 'final_total', v_final_total
  );
END;
$$;
REVOKE ALL ON FUNCTION public.quote_cod_order(JSONB,TEXT,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.quote_cod_order(JSONB,TEXT,TEXT) TO anon, authenticated, service_role;

-- Wire compatibility for an already-open storefront. The retired flag is
-- accepted but never enables a Free-Pair reward; the current server-derived
-- cycle quote is authoritative. Removing this overload would break existing
-- checkouts during the schema-before-storefront rollout.
CREATE OR REPLACE FUNCTION public.quote_cod_order(
  p_items JSONB, p_email TEXT, p_promo_code TEXT, p_redeem_free_reward BOOLEAN
)
RETURNS JSONB LANGUAGE sql SECURITY DEFINER SET search_path = public, auth, pg_temp AS $$
  SELECT public.quote_cod_order(p_items, p_email, p_promo_code);
$$;
REVOKE ALL ON FUNCTION public.quote_cod_order(JSONB,TEXT,TEXT,BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.quote_cod_order(JSONB,TEXT,TEXT,BOOLEAN) TO anon, authenticated, service_role;

-- Authoritative order creation. The request ID is handled inside this core so
-- retries cannot create a second order or reserve a second position.
CREATE OR REPLACE FUNCTION public.create_cod_order_core(
  p_full_name TEXT, p_email TEXT, p_phone TEXT, p_governorate TEXT, p_city TEXT,
  p_address TEXT, p_notes TEXT, p_items JSONB, p_promo_code TEXT,
  p_checkout_request_id UUID
)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth, pg_temp AS $$
DECLARE
  v_clean_email TEXT := LOWER(BTRIM(COALESCE(p_email, '')));
  v_clean_name TEXT := BTRIM(COALESCE(p_full_name, ''));
  v_clean_phone TEXT := BTRIM(COALESCE(p_phone, ''));
  v_clean_gov TEXT := BTRIM(COALESCE(p_governorate, ''));
  v_clean_city TEXT := BTRIM(COALESCE(p_city, ''));
  v_clean_address TEXT := BTRIM(COALESCE(p_address, ''));
  v_clean_notes TEXT := BTRIM(COALESCE(p_notes, ''));
  v_clean_promo TEXT := UPPER(BTRIM(COALESCE(p_promo_code, '')));
  v_uid UUID := auth.uid();
  v_order_auth_uid UUID;
  v_existing_ref TEXT;
  v_existing_email TEXT;
  v_item JSONB;
  v_variant RECORD;
  v_qty INTEGER;
  v_membership_id UUID;
  v_membership_email TEXT;
  v_membership_auth UUID;
  v_quote JSONB;
  v_benefit JSONB;
  v_benefit_membership UUID;
  v_abs_seq INTEGER;
  v_position INTEGER;
  v_percent NUMERIC(5,2) := 0;
  v_loyalty_amount NUMERIC(10,2) := 0;
  v_customer_id UUID;
  v_customer_auth UUID;
  v_order_id UUID;
  v_order_ref TEXT;
  v_email_rule public.discount_rules%ROWTYPE;
  v_promo_rule public.discount_rules%ROWTYPE;
BEGIN
  IF v_clean_name = '' OR v_clean_phone = '' OR v_clean_gov = '' OR v_clean_city = '' OR v_clean_address = '' THEN
    RAISE EXCEPTION 'Please complete all required delivery details.';
  END IF;
  IF v_clean_email !~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$' THEN
    RAISE EXCEPTION 'A valid email address is required before placing your order.';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Your shopping bag is empty.';
  END IF;

  IF p_checkout_request_id IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_checkout_request_id::TEXT, 0));
    SELECT order_reference, customer_email INTO v_existing_ref, v_existing_email
    FROM public.orders WHERE checkout_request_id = p_checkout_request_id;
    IF FOUND THEN
      IF LOWER(BTRIM(v_existing_email)) <> v_clean_email THEN
        RAISE EXCEPTION 'This checkout request cannot be reused with that email.';
      END IF;
      RETURN public.get_order_confirmation(v_existing_ref, v_clean_email);
    END IF;
  END IF;

  IF v_uid IS NOT NULL AND NOT public.is_admin() AND EXISTS (
    SELECT 1 FROM auth.users u WHERE u.id = v_uid AND u.deleted_at IS NULL
      AND LOWER(BTRIM(u.email)) = v_clean_email
  ) THEN
    v_order_auth_uid := v_uid;
  END IF;

  -- Serialize activation and checkout for this email before reading membership.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('tws-membership:' || v_clean_email, 0));
  SELECT * INTO v_membership_id, v_membership_email, v_membership_auth
  FROM public.loyalty_membership_for(v_uid, v_clean_email);
  IF v_membership_id IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('tws-cycle:' || v_membership_id::TEXT, 0));
    -- The row lock makes quote-then-create deterministic across concurrent checkouts.
    SELECT m.id INTO v_membership_id FROM public.loyalty_memberships m
    WHERE m.id = v_membership_id FOR UPDATE;
  END IF;

  -- Lock every selected variant in a deterministic order before quoting.
  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_items) ORDER BY (value->>'variant_id')::UUID
  LOOP
    v_qty := COALESCE((v_item->>'quantity')::INTEGER, 0);
    IF v_qty <= 0 THEN RAISE EXCEPTION 'Invalid quantity specified.'; END IF;
    SELECT pv.id, pv.stock_quantity, pv.is_active, pv.color_name, pv.size_name,
           p.name, p.is_published
    INTO v_variant
    FROM public.product_variants pv JOIN public.products p ON p.id = pv.product_id
    WHERE pv.id = (v_item->>'variant_id')::UUID
    FOR UPDATE OF pv;
    IF NOT FOUND OR v_variant.is_published = FALSE OR v_variant.is_active = FALSE THEN
      RAISE EXCEPTION 'One of the selected products is no longer available.';
    END IF;
    IF v_variant.stock_quantity < v_qty THEN
      RAISE EXCEPTION 'Insufficient stock for % (% / %). Available: %',
        v_variant.name, v_variant.color_name, v_variant.size_name, v_variant.stock_quantity;
    END IF;
  END LOOP;

  -- Serialize discount-rule usage counters with other checkouts.
  PERFORM 1 FROM public.discount_rules WHERE rule_type IN ('email_auto','promo_code') FOR UPDATE;

  v_quote := public.quote_cod_order(p_items, v_clean_email, p_promo_code);
  IF v_quote->>'valid' <> 'true' THEN
    RAISE EXCEPTION 'Your bag could not be verified. Please review item availability.';
  END IF;
  IF NULLIF(v_quote->>'promo_error', '') IS NOT NULL THEN
    RAISE EXCEPTION '%', v_quote->>'promo_error';
  END IF;

  v_benefit := public.loyalty_cycle_benefit(v_uid, v_clean_email);
  v_benefit_membership := NULLIF(v_benefit->>'membership_id', '')::UUID;
  v_abs_seq := NULLIF(v_benefit->>'abs_seq', '')::INTEGER;
  v_position := NULLIF(v_benefit->>'cycle_position', '')::INTEGER;
  v_percent := COALESCE((v_benefit->>'percent')::NUMERIC, 0);
  v_loyalty_amount := COALESCE((v_quote->>'loyalty_discount_amount')::NUMERIC, 0);
  IF v_loyalty_amount > 0 AND (v_benefit_membership IS NULL OR COALESCE((v_benefit->>'taken')::BOOLEAN, TRUE)) THEN
    RAISE EXCEPTION 'The loyalty reward slot changed. Please review your total and try again.';
  END IF;

  SELECT c.id, c.auth_user_id INTO v_customer_id, v_customer_auth
  FROM public.customers c WHERE LOWER(BTRIM(c.email)) = v_clean_email LIMIT 1;
  IF v_customer_id IS NULL THEN
    INSERT INTO public.customers(full_name, email, phone, governorate, city, address)
    VALUES (v_clean_name, v_clean_email, v_clean_phone, v_clean_gov, v_clean_city, v_clean_address)
    RETURNING id INTO v_customer_id;
  ELSE
    IF v_order_auth_uid IS NOT NULL AND v_customer_auth IS NOT NULL AND v_customer_auth <> v_order_auth_uid THEN
      RAISE EXCEPTION 'This customer profile belongs to another account.';
    END IF;
    UPDATE public.customers SET
      full_name = v_clean_name, phone = v_clean_phone, governorate = v_clean_gov,
      city = v_clean_city, address = v_clean_address,
      auth_user_id = CASE WHEN v_order_auth_uid IS NOT NULL
        THEN COALESCE(auth_user_id, v_order_auth_uid) ELSE auth_user_id END,
      updated_at = NOW()
    WHERE id = v_customer_id;
  END IF;

  v_order_ref := 'TWS-' || TO_CHAR(NOW(), 'YYYY') || '-' || UPPER(LEFT(REPLACE(gen_random_uuid()::TEXT, '-', ''), 12));
  INSERT INTO public.orders(
    order_reference, customer_id, auth_user_id, customer_name, customer_email,
    customer_phone, governorate, city, delivery_address, order_notes,
    payment_method, payment_status, checkout_request_id, subtotal, shipping_cost,
    email_discount_amount, loyalty_discount_amount, loyalty_discount_percent,
    loyalty_seq, loyalty_model, promo_discount_amount, discount_total,
    applied_promo_code, total_amount, status
  ) VALUES (
    v_order_ref, v_customer_id, v_order_auth_uid, v_clean_name, v_clean_email,
    v_clean_phone, v_clean_gov, v_clean_city, v_clean_address, v_clean_notes,
    'COD', 'pending', p_checkout_request_id,
    (v_quote->>'subtotal')::NUMERIC, (v_quote->>'shipping_cost')::NUMERIC,
    COALESCE((v_quote->>'email_discount_amount')::NUMERIC, 0), v_loyalty_amount,
    CASE WHEN v_loyalty_amount > 0 THEN v_percent ELSE 0 END,
    CASE WHEN v_loyalty_amount > 0 THEN v_abs_seq END,
    CASE WHEN v_loyalty_amount > 0 THEN 'cycle' END,
    COALESCE((v_quote->>'promo_discount_amount')::NUMERIC, 0),
    (v_quote->>'discount_total')::NUMERIC, v_quote->>'promo_code_applied',
    (v_quote->>'final_total')::NUMERIC, 'pending'
  ) RETURNING id INTO v_order_id;

  IF v_loyalty_amount > 0 THEN
    INSERT INTO public.loyalty_cycle_rewards(
      membership_id, order_id, abs_seq, cycle_position, percent, discount_amount, status
    ) VALUES (
      v_benefit_membership, v_order_id, v_abs_seq, v_position, v_percent, v_loyalty_amount, 'reserved'
    );
  END IF;

  -- The quote contains database-priced lines; never trust browser prices.
  FOR v_item IN SELECT * FROM jsonb_array_elements(v_quote->'items') LOOP
    INSERT INTO public.order_items(
      order_id, product_id, variant_id, product_name, product_slug, product_image,
      color_name, color_hex, size_name, unit_price, quantity, line_total
    ) VALUES (
      v_order_id, (v_item->>'product_id')::UUID, (v_item->>'variant_id')::UUID,
      v_item->>'product_name', v_item->>'product_slug', v_item->>'product_image',
      v_item->>'color_name', v_item->>'color_hex', v_item->>'size_name',
      (v_item->>'unit_price')::NUMERIC, (v_item->>'quantity')::INTEGER,
      (v_item->>'line_total')::NUMERIC
    );
    UPDATE public.product_variants
    SET stock_quantity = stock_quantity - (v_item->>'quantity')::INTEGER
    WHERE id = (v_item->>'variant_id')::UUID
      AND stock_quantity >= (v_item->>'quantity')::INTEGER;
    IF NOT FOUND THEN RAISE EXCEPTION 'Insufficient stock while saving the order.'; END IF;
  END LOOP;

  IF COALESCE((v_quote->>'email_discount_amount')::NUMERIC, 0) > 0 THEN
    SELECT * INTO v_email_rule FROM public.discount_rules
    WHERE rule_type = 'email_auto' AND is_active = TRUE
      AND (starts_at IS NULL OR starts_at <= NOW()) AND (ends_at IS NULL OR ends_at >= NOW())
      AND (max_uses IS NULL OR uses_count < max_uses)
      AND (v_quote->>'subtotal')::NUMERIC >= min_order_amount
      AND discount_percent = (v_quote->>'email_discount_percent')::NUMERIC
    ORDER BY discount_percent DESC, id LIMIT 1;
    IF v_email_rule.id IS NULL THEN RAISE EXCEPTION 'The email discount rule is unavailable.'; END IF;
    INSERT INTO public.discount_usage(discount_rule_id, order_id, customer_email, discount_amount)
    VALUES (v_email_rule.id, v_order_id, v_clean_email, (v_quote->>'email_discount_amount')::NUMERIC);
    UPDATE public.discount_rules SET uses_count = uses_count + 1 WHERE id = v_email_rule.id;
  END IF;
  IF COALESCE((v_quote->>'promo_discount_amount')::NUMERIC, 0) > 0 THEN
    SELECT * INTO v_promo_rule FROM public.discount_rules
    WHERE rule_type = 'promo_code' AND UPPER(code) = v_clean_promo;
    IF v_promo_rule.id IS NULL THEN RAISE EXCEPTION 'The promo code is unavailable.'; END IF;
    INSERT INTO public.discount_usage(discount_rule_id, order_id, customer_email, discount_amount)
    VALUES (v_promo_rule.id, v_order_id, v_clean_email, (v_quote->>'promo_discount_amount')::NUMERIC);
    UPDATE public.discount_rules SET uses_count = uses_count + 1 WHERE id = v_promo_rule.id;
  END IF;

  RETURN public.get_order_confirmation(v_order_ref, v_clean_email);
END;
$$;
REVOKE ALL ON FUNCTION public.create_cod_order_core(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT,UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_cod_order_core(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT,UUID) TO service_role;

-- Older integrations could call the core with the retired Boolean argument.
-- Keep that signature as a narrow adapter; it cannot enable Free-Pair pricing.
CREATE OR REPLACE FUNCTION public.create_cod_order_core(
  p_full_name TEXT, p_email TEXT, p_phone TEXT, p_governorate TEXT, p_city TEXT,
  p_address TEXT, p_notes TEXT, p_items JSONB, p_promo_code TEXT,
  p_redeem_free_reward BOOLEAN
)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth, pg_temp AS $$
BEGIN
  RETURN public.create_cod_order_core(
    p_full_name, p_email, p_phone, p_governorate, p_city, p_address, p_notes,
    p_items, p_promo_code, NULL::UUID
  );
END;
$$;
REVOKE ALL ON FUNCTION public.create_cod_order_core(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT,BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_cod_order_core(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT,BOOLEAN) TO service_role;

-- The current public checkout signatures remain available. The former
-- idempotent twelve-argument signature is added below as a compatibility
-- adapter; no Free-Pair redemption flag is honored.
CREATE OR REPLACE FUNCTION public.create_cod_order(
  p_full_name TEXT, p_email TEXT, p_phone TEXT, p_governorate TEXT, p_city TEXT,
  p_address TEXT, p_notes TEXT DEFAULT '', p_items JSONB DEFAULT '[]'::jsonb,
  p_promo_code TEXT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth, pg_temp AS $$
BEGIN
  RETURN public.create_cod_order_core(p_full_name,p_email,p_phone,p_governorate,p_city,p_address,p_notes,p_items,p_promo_code,NULL::UUID);
END;
$$;
CREATE OR REPLACE FUNCTION public.create_cod_order(
  p_full_name TEXT, p_email TEXT, p_phone TEXT, p_governorate TEXT, p_city TEXT,
  p_address TEXT, p_notes TEXT, p_items JSONB, p_promo_code TEXT, p_payment_method TEXT
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth, pg_temp AS $$
BEGIN
  IF p_payment_method IS DISTINCT FROM 'COD' THEN RAISE EXCEPTION 'Cash on delivery is the only supported payment method.'; END IF;
  RETURN public.create_cod_order_core(p_full_name,p_email,p_phone,p_governorate,p_city,p_address,p_notes,p_items,p_promo_code,NULL::UUID);
END;
$$;
CREATE OR REPLACE FUNCTION public.create_cod_order(
  p_full_name TEXT, p_email TEXT, p_phone TEXT, p_governorate TEXT, p_city TEXT,
  p_address TEXT, p_notes TEXT, p_items JSONB, p_promo_code TEXT, p_payment_method TEXT,
  p_checkout_request_id UUID
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth, pg_temp AS $$
BEGIN
  IF p_payment_method IS DISTINCT FROM 'COD' THEN RAISE EXCEPTION 'Cash on delivery is the only supported payment method.'; END IF;
  IF p_checkout_request_id IS NULL THEN RAISE EXCEPTION 'A checkout request ID is required.'; END IF;
  RETURN public.create_cod_order_core(p_full_name,p_email,p_phone,p_governorate,p_city,p_address,p_notes,p_items,p_promo_code,p_checkout_request_id);
END;
$$;
REVOKE ALL ON FUNCTION public.create_cod_order(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_cod_order(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_cod_order(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT,TEXT,UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_cod_order(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_cod_order(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT,TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_cod_order(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT,TEXT,UUID) TO anon, authenticated, service_role;

-- Compatibility for the pre-015 twelve-argument RPC. The new eleven-argument
-- implementation owns validation, idempotency and cycle pricing; the obsolete
-- Boolean is deliberately ignored rather than allowed to change the total.
CREATE OR REPLACE FUNCTION public.create_cod_order(
  p_full_name TEXT, p_email TEXT, p_phone TEXT, p_governorate TEXT, p_city TEXT,
  p_address TEXT, p_notes TEXT, p_items JSONB, p_promo_code TEXT,
  p_payment_method TEXT, p_checkout_request_id UUID, p_redeem_free_reward BOOLEAN
)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth, pg_temp AS $$
BEGIN
  RETURN public.create_cod_order(
    p_full_name, p_email, p_phone, p_governorate, p_city, p_address, p_notes,
    p_items, p_promo_code, p_payment_method, p_checkout_request_id
  );
END;
$$;
REVOKE ALL ON FUNCTION public.create_cod_order(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT,TEXT,UUID,BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_cod_order(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT,TEXT,UUID,BOOLEAN) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.order_items_payload(p_order_id UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'product_name', product_name, 'product_slug', product_slug, 'product_image', product_image,
    'color_name', color_name, 'color_hex', color_hex, 'size_name', size_name,
    'unit_price', unit_price, 'quantity', quantity, 'line_total', line_total
  )), '[]'::jsonb)
  FROM public.order_items WHERE order_id = p_order_id;
$$;
REVOKE ALL ON FUNCTION public.order_items_payload(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.order_items_payload(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.order_tracking_stage(p_status TEXT)
RETURNS JSONB LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE p_status
    WHEN 'pending' THEN jsonb_build_object('step',1,'code','accepted','label','Accepted','description','Order accepted.','is_completed',FALSE,'is_cancelled',FALSE)
    WHEN 'confirmed' THEN jsonb_build_object('step',1,'code','accepted','label','Accepted','description','Order accepted.','is_completed',FALSE,'is_cancelled',FALSE)
    WHEN 'processing' THEN jsonb_build_object('step',2,'code','preparing','label','Preparing','description','Order is being prepared.','is_completed',FALSE,'is_cancelled',FALSE)
    WHEN 'ready' THEN jsonb_build_object('step',3,'code','ready','label','Ready / Not Shipped','description','Order has not left yet.','is_completed',FALSE,'is_cancelled',FALSE)
    WHEN 'shipped' THEN jsonb_build_object('step',4,'code','out_for_delivery','label','Out for Delivery','description','Order is on its way.','is_completed',FALSE,'is_cancelled',FALSE)
    WHEN 'delivered' THEN jsonb_build_object('step',5,'code','delivered','label','Delivered','description','Order delivered. Payment confirmation determines loyalty completion.','is_completed',TRUE,'is_cancelled',FALSE)
    WHEN 'cancelled' THEN jsonb_build_object('step',0,'code','cancelled','label','Cancelled','description','Order was cancelled.','is_completed',FALSE,'is_cancelled',TRUE)
    WHEN 'refused' THEN jsonb_build_object('step',0,'code','cancelled','label','Refused','description','Delivery was refused.','is_completed',FALSE,'is_cancelled',TRUE)
    ELSE jsonb_build_object('step',1,'code','accepted','label','Accepted','description','Order accepted.','is_completed',FALSE,'is_cancelled',FALSE)
  END;
$$;
REVOKE ALL ON FUNCTION public.order_tracking_stage(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.order_tracking_stage(TEXT) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_order_confirmation(p_order_reference TEXT, p_email TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_position INTEGER;
  v_reward_type TEXT;
BEGIN
  IF NULLIF(BTRIM(COALESCE(p_order_reference,'')), '') IS NULL OR NULLIF(BTRIM(COALESCE(p_email,'')), '') IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO v_order FROM public.orders
  WHERE UPPER(order_reference) = UPPER(TRIM(p_order_reference))
    AND LOWER(customer_email) = LOWER(TRIM(p_email)) LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_position := CASE WHEN v_order.loyalty_model = 'cycle' AND v_order.loyalty_seq IS NOT NULL
    THEN ((v_order.loyalty_seq - 1) % 5) + 1 END;
  v_reward_type := public.loyalty_position_type(v_position);
  RETURN jsonb_build_object(
    'order_id', v_order.id, 'order_reference', v_order.order_reference,
    'customer_name', v_order.customer_name, 'customer_email', v_order.customer_email,
    'customer_phone', v_order.customer_phone, 'governorate', v_order.governorate,
    'city', v_order.city, 'delivery_address', v_order.delivery_address,
    'order_notes', v_order.order_notes, 'payment_method', v_order.payment_method,
    'payment_status', v_order.payment_status, 'payment_collected_at', v_order.payment_collected_at,
    'subtotal', v_order.subtotal, 'shipping_cost', v_order.shipping_cost,
    'email_discount_amount', v_order.email_discount_amount,
    'loyalty_model', v_order.loyalty_model,
    'loyalty_discount_amount', v_order.loyalty_discount_amount,
    'loyalty_discount_percent', v_order.loyalty_discount_percent,
    'loyalty_reward_type', v_reward_type, 'loyalty_order_seq', v_order.loyalty_seq,
    'loyalty_order_in_cycle', v_position, 'promo_discount_amount', v_order.promo_discount_amount,
    'discount_total', v_order.discount_total, 'applied_promo_code', v_order.applied_promo_code,
    'total_amount', v_order.total_amount, 'status', v_order.status,
    'tracking', public.order_tracking_stage(v_order.status), 'created_at', v_order.created_at,
    'updated_at', v_order.updated_at, 'items', public.order_items_payload(v_order.id)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_order_confirmation(TEXT,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_order_confirmation(TEXT,TEXT) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.track_order(p_order_reference TEXT, p_email TEXT)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.get_order_confirmation(p_order_reference, p_email);
$$;
REVOKE ALL ON FUNCTION public.track_order(TEXT,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.track_order(TEXT,TEXT) TO anon, authenticated, service_role;

-- A full refund is an independent reason not to count an order. This helper
-- is also safe on fresh installs which have not applied 013's refund table.
CREATE OR REPLACE FUNCTION public.loyalty_order_has_full_refund(p_order_id UUID, p_total NUMERIC)
RETURNS BOOLEAN LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_order_id IS NULL OR p_total IS NULL OR p_total <= 0
     OR to_regclass('public.order_refunds') IS NULL THEN
    RETURN FALSE;
  END IF;
  RETURN (
    SELECT COALESCE(SUM(amount), 0) >= p_total
    FROM public.order_refunds WHERE order_id = p_order_id
  );
END;
$$;
REVOKE ALL ON FUNCTION public.loyalty_order_has_full_refund(UUID, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.loyalty_order_has_full_refund(UUID, NUMERIC) TO service_role;

-- Keep the ledger synchronized with both facts required for completion. The
-- trigger also handles reopening a cancelled order: a conflicting new reward
-- reservation makes the update fail instead of silently losing either reward.
CREATE OR REPLACE FUNCTION public.sync_loyalty_cycle_completion()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_full_refund BOOLEAN;
BEGIN
  v_full_refund := public.loyalty_order_has_full_refund(NEW.id, NEW.total_amount);
  UPDATE public.loyalty_cycle_rewards r
  SET status = CASE
    WHEN NEW.status IN ('cancelled','refused') OR NEW.payment_status = 'refunded' OR v_full_refund THEN 'released'
    WHEN NEW.status = 'delivered'
     AND NEW.payment_status IN ('confirmed','collected','paid') THEN 'redeemed'
    ELSE 'reserved'
  END
  WHERE r.order_id = NEW.id;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_loyalty_cycle_completion() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_sync_loyalty_cycle_completion ON public.orders;
CREATE TRIGGER trg_sync_loyalty_cycle_completion
  AFTER INSERT OR UPDATE OF status, payment_status ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.sync_loyalty_cycle_completion();

-- Staff order transitions retain inventory/history behavior, but loyalty state
-- is exclusively derived by the trigger above; no reward rows are edited here.
CREATE OR REPLACE FUNCTION public.admin_update_order_status(p_order_id UUID, p_new_status TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth, pg_temp AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_item RECORD;
  v_was_inactive BOOLEAN;
  v_is_inactive BOOLEAN;
  v_full_refund BOOLEAN;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Unauthorized: Admin access required.'; END IF;
  IF p_new_status NOT IN ('pending','confirmed','processing','ready','shipped','delivered','cancelled','refused') THEN
    RAISE EXCEPTION 'Invalid order status.';
  END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found.'; END IF;
  IF v_order.status = p_new_status THEN RETURN; END IF;

  v_was_inactive := v_order.status IN ('cancelled','refused');
  v_is_inactive := p_new_status IN ('cancelled','refused');
  IF v_was_inactive AND NOT v_is_inactive
     AND public.loyalty_order_has_full_refund(p_order_id, v_order.total_amount) THEN
    RAISE EXCEPTION 'A fully refunded order cannot be reactivated.';
  END IF;
  IF NOT v_was_inactive AND v_is_inactive THEN
    FOR v_item IN SELECT variant_id, quantity FROM public.order_items
      WHERE order_id = p_order_id AND variant_id IS NOT NULL LOOP
      UPDATE public.product_variants SET stock_quantity = stock_quantity + v_item.quantity
      WHERE id = v_item.variant_id;
    END LOOP;
  ELSIF v_was_inactive AND NOT v_is_inactive THEN
    FOR v_item IN SELECT variant_id, quantity FROM public.order_items
      WHERE order_id = p_order_id AND variant_id IS NOT NULL LOOP
      UPDATE public.product_variants
      SET stock_quantity = stock_quantity - v_item.quantity
      WHERE id = v_item.variant_id AND stock_quantity >= v_item.quantity;
      IF NOT FOUND THEN RAISE EXCEPTION 'Insufficient stock to reactivate order.'; END IF;
    END LOOP;
  END IF;
  UPDATE public.orders SET status = p_new_status WHERE id = p_order_id;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_update_order_status(UUID,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_update_order_status(UUID,TEXT) TO authenticated, service_role;

-- COD has no online payment webhook. Staff explicitly record collection; the
-- accepted synonyms make older console integrations safe during the upgrade.
CREATE OR REPLACE FUNCTION public.admin_update_order_payment(p_order_id UUID, p_payment_status TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth, pg_temp AS $$
DECLARE
  v_status TEXT := CASE
    WHEN p_payment_status IN ('confirmed','collected','paid') THEN 'confirmed'
    WHEN p_payment_status IN ('pending','unpaid') THEN 'pending'
    WHEN p_payment_status = 'refunded' THEN 'refunded'
    ELSE NULL
  END;
  v_order public.orders%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Unauthorized: Admin access required.'; END IF;
  IF v_status IS NULL THEN RAISE EXCEPTION 'Invalid payment status.'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found.'; END IF;
  IF v_status = 'confirmed'
     AND public.loyalty_order_has_full_refund(p_order_id, v_order.total_amount) THEN
    RAISE EXCEPTION 'A full refund is already recorded for this order.';
  END IF;
  UPDATE public.orders
  SET payment_status = v_status,
      payment_collected_at = CASE
        WHEN v_status = 'confirmed' THEN COALESCE(payment_collected_at, NOW())
        WHEN v_status = 'pending' THEN NULL
        ELSE payment_collected_at
      END
  WHERE id = p_order_id;
  RETURN jsonb_build_object('order_id', p_order_id, 'payment_status', v_status);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_update_order_payment(UUID,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_update_order_payment(UUID,TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_confirm_order_payment(p_order_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth, pg_temp AS $$
BEGIN
  RETURN public.admin_update_order_payment(p_order_id, 'confirmed');
END;
$$;
REVOKE ALL ON FUNCTION public.admin_confirm_order_payment(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_confirm_order_payment(UUID) TO authenticated, service_role;

-- A full refund removes the payment-confirmation basis for cycle completion.
-- Partial refunds do not erase the fact that the order was paid.
CREATE OR REPLACE FUNCTION public.sync_refund_payment_status()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_order_id UUID := COALESCE(NEW.order_id, OLD.order_id);
  v_total NUMERIC;
  v_refunded NUMERIC;
  v_payment_status TEXT;
  v_collected_at TIMESTAMPTZ;
  v_desired_status TEXT;
BEGIN
  SELECT total_amount, payment_status, payment_collected_at
    INTO v_total, v_payment_status, v_collected_at
    FROM public.orders WHERE id = v_order_id FOR UPDATE;
  IF v_total IS NULL THEN RETURN COALESCE(NEW, OLD); END IF;
  SELECT COALESCE(SUM(amount),0) INTO v_refunded FROM public.order_refunds WHERE order_id = v_order_id;

  v_desired_status := v_payment_status;
  -- A refund record on an unpaid cancelled order must not invent a payment.
  -- Only a previously paid (or already refunded) order can enter refunded state.
  IF v_refunded > 0 AND v_refunded >= v_total
     AND v_payment_status IN ('confirmed','collected','paid','refunded') THEN
    v_desired_status := 'refunded';
  ELSIF v_refunded < v_total
     AND v_payment_status = 'refunded' AND v_collected_at IS NOT NULL THEN
    -- Refund rows are normally immutable, but if an audited correction removes
    -- the full-refund record, restore the original collection basis.
    v_desired_status := 'confirmed';
  END IF;
  -- Write even when the value is unchanged so the order trigger always
  -- re-evaluates the cycle after a refund insert, update or delete.
  UPDATE public.orders SET payment_status = v_desired_status WHERE id = v_order_id;
  RETURN COALESCE(NEW, OLD);
END;
$$;
REVOKE ALL ON FUNCTION public.sync_refund_payment_status() FROM PUBLIC;
DO $$
BEGIN
  IF to_regclass('public.order_refunds') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_sync_refund_payment_status ON public.order_refunds;
    CREATE TRIGGER trg_sync_refund_payment_status
      AFTER INSERT OR UPDATE OR DELETE ON public.order_refunds
      FOR EACH ROW EXECUTE FUNCTION public.sync_refund_payment_status();
  END IF;
END;
$$;

-- Replace the 013 cancelled-only guard with the complete payment/refund
-- lifecycle. Cancelled/refused orders retain the original refund-record behavior;
-- a non-cancelled order must already have a confirmed payment basis. The refund
-- trigger below/above then derives payment and loyalty state from the ledger.
CREATE OR REPLACE FUNCTION public.admin_record_refund(
  p_order_id UUID,
  p_amount NUMERIC,
  p_reason TEXT
)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth, pg_temp AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_already NUMERIC;
  v_amount NUMERIC(10,2);
  v_id UUID;
  v_payment_status TEXT;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: Admin access required.';
  END IF;
  v_amount := ROUND(COALESCE(p_amount, 0), 2);
  IF p_amount IS NULL OR v_amount <= 0 THEN
    RAISE EXCEPTION 'Enter a refund amount greater than zero.';
  END IF;
  IF length(btrim(COALESCE(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'A reason is required for every refund record.';
  END IF;
  IF length(btrim(p_reason)) > 300 THEN
    RAISE EXCEPTION 'A refund reason cannot exceed 300 characters.';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found.';
  END IF;
  IF v_order.status NOT IN ('cancelled', 'refused')
     AND v_order.payment_status NOT IN ('confirmed', 'collected', 'paid', 'refunded') THEN
    RAISE EXCEPTION 'Only a paid order or a cancelled/refused order can carry a refund record.';
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO v_already
  FROM public.order_refunds WHERE order_id = p_order_id;

  IF v_already + v_amount > v_order.total_amount THEN
    RAISE EXCEPTION 'That refund exceeds the order total (already recorded %, order total %).',
      v_already, v_order.total_amount;
  END IF;

  INSERT INTO public.order_refunds (order_id, amount, reason, actor_id, actor_email)
  VALUES (
    p_order_id,
    v_amount,
    btrim(p_reason),
    auth.uid(),
    (SELECT email FROM public.admin_users WHERE id = auth.uid())
  )
  RETURNING id INTO v_id;

  SELECT payment_status INTO v_payment_status FROM public.orders WHERE id = p_order_id;
  RETURN jsonb_build_object(
    'id', v_id,
    'order_id', p_order_id,
    'amount', v_amount,
    'reason', btrim(p_reason),
    'refunded_total', v_already + v_amount,
    'payment_status', v_payment_status
  );
END;
$$;
REVOKE ALL ON FUNCTION public.admin_record_refund(UUID, NUMERIC, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_record_refund(UUID, NUMERIC, TEXT) TO authenticated, service_role;

-- Authenticated customer account. Old Free-Pair fields are intentionally not
-- emitted. Orders remain available with their original totals and payment state.
CREATE OR REPLACE FUNCTION public.get_customer_account_overview()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, auth, pg_temp AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_user RECORD;
  v_customer public.customers%ROWTYPE;
  v_email TEXT;
  v_name TEXT;
  v_membership_id UUID;
  v_benefit JSONB;
  v_completed INTEGER := 0;
  v_progress INTEGER := 0;
  v_next_seq INTEGER;
  v_next_position INTEGER;
  v_next_available BOOLEAN := FALSE;
  v_orders JSONB := '[]'::jsonb;
  v_rewards JSONB := '[]'::jsonb;
  v_milestones JSONB := '[]'::jsonb;
  v_email_submitted BOOLEAN := FALSE;
  v_email_used BOOLEAN := FALSE;
  v_email_eligible BOOLEAN := FALSE;
  v_email_percent NUMERIC(5,2) := 10;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
  IF public.is_admin() THEN RETURN NULL; END IF;
  SELECT id,email,raw_user_meta_data,created_at INTO v_user
  FROM auth.users WHERE id=v_uid AND deleted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account not found.'; END IF;
  v_email := LOWER(BTRIM(COALESCE(v_user.email,'')));
  IF v_email = '' THEN RAISE EXCEPTION 'Valid account email required.'; END IF;
  SELECT * INTO v_customer FROM public.customers c
  WHERE c.auth_user_id=v_uid OR (c.auth_user_id IS NULL AND LOWER(BTRIM(c.email))=v_email)
  ORDER BY (c.auth_user_id=v_uid) DESC,c.updated_at DESC LIMIT 1;
  v_name := COALESCE(NULLIF(BTRIM(COALESCE(v_customer.full_name,'')),''),
    NULLIF(BTRIM(COALESCE(v_user.raw_user_meta_data->>'full_name','')),''),
    NULLIF(BTRIM(COALESCE(v_user.raw_user_meta_data->>'name','')),''),'');
  SELECT m.id INTO v_membership_id FROM public.loyalty_memberships m
  WHERE m.auth_user_id=v_uid OR (m.auth_user_id IS NULL AND m.email=v_email)
  ORDER BY (m.auth_user_id=v_uid) DESC LIMIT 1;
  v_benefit := public.loyalty_cycle_benefit(v_uid,v_email);
  v_completed := COALESCE((v_benefit->>'completed')::INTEGER,0);
  v_progress := MOD(v_completed,5);
  v_next_seq := NULLIF(v_benefit->>'abs_seq','')::INTEGER;
  v_next_position := NULLIF(v_benefit->>'cycle_position','')::INTEGER;
  v_next_available := COALESCE((v_benefit->>'next_reward_available')::BOOLEAN,FALSE);

  SELECT COALESCE(jsonb_agg(order_row ORDER BY created_at DESC),'[]'::jsonb) INTO v_orders FROM (
    SELECT o.created_at, jsonb_build_object(
      'order_id',o.id,'order_reference',o.order_reference,'status',o.status,
      'is_completed',(o.status='delivered' AND o.payment_status IN ('confirmed','collected','paid')
        AND NOT public.loyalty_order_has_full_refund(o.id,o.total_amount)),
      'is_cancelled',(o.status IN ('cancelled','refused')),
      'tracking',public.order_tracking_stage(o.status),'payment_method',o.payment_method,
      'payment_status',o.payment_status,'payment_collected_at',o.payment_collected_at,
      'subtotal',o.subtotal,'shipping_cost',o.shipping_cost,'email_discount_amount',o.email_discount_amount,
      'loyalty_model',o.loyalty_model,
      'loyalty_discount_amount',o.loyalty_discount_amount,'loyalty_discount_percent',o.loyalty_discount_percent,
      'loyalty_reward_type',public.loyalty_position_type(CASE WHEN o.loyalty_model='cycle' AND o.loyalty_seq IS NOT NULL THEN ((o.loyalty_seq-1)%5)+1 END),
      'loyalty_order_seq',o.loyalty_seq,
      'loyalty_order_in_cycle',CASE WHEN o.loyalty_model='cycle' AND o.loyalty_seq IS NOT NULL THEN ((o.loyalty_seq-1)%5)+1 END,
      'promo_discount_amount',o.promo_discount_amount,'discount_total',o.discount_total,
      'applied_promo_code',o.applied_promo_code,'total_amount',o.total_amount,
      'city',o.city,'governorate',o.governorate,'created_at',o.created_at,'updated_at',o.updated_at,
      'items',COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'product_name',oi.product_name,'product_slug',oi.product_slug,'product_image',oi.product_image,
        'color_name',oi.color_name,'color_hex',oi.color_hex,'size_name',oi.size_name,
        'unit_price',oi.unit_price,'quantity',oi.quantity,'line_total',oi.line_total))
        FROM public.order_items oi WHERE oi.order_id=o.id),'[]'::jsonb)
    ) AS order_row
    FROM public.orders o
    WHERE o.auth_user_id=v_uid OR (o.auth_user_id IS NULL AND LOWER(BTRIM(o.customer_email))=v_email)
  ) sub;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id',r.id,'reward_type',public.loyalty_position_type(r.cycle_position),
    'label',public.loyalty_position_label(r.cycle_position),'status',r.status,
    'abs_seq',r.abs_seq,'cycle_position',r.cycle_position,'percent',r.percent,
    'order_reference',o.order_reference,'order_status',o.status,
    'payment_status',o.payment_status,'discount_amount',r.discount_amount,'created_at',r.created_at
  ) ORDER BY r.abs_seq DESC,r.created_at DESC),'[]'::jsonb) INTO v_rewards
  FROM public.loyalty_cycle_rewards r LEFT JOIN public.orders o ON o.id=r.order_id
  WHERE r.membership_id=v_membership_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'seq',g.slot,'order_in_cycle',g.slot,
    'reward_type',public.loyalty_position_type(g.slot),
    'label',public.loyalty_position_label(g.slot),
    'state',CASE WHEN r.id IS NOT NULL AND r.status='redeemed' THEN 'completed'
      WHEN r.id IS NOT NULL AND r.status='reserved' THEN 'reserved'
      WHEN g.slot=v_next_position AND v_next_available THEN 'available' ELSE 'upcoming' END,
    'order_reference',o.order_reference,'discount_amount',COALESCE(r.discount_amount,0)
  ) ORDER BY g.slot),'[]'::jsonb) INTO v_milestones
  FROM generate_series(1,5) AS g(slot)
  LEFT JOIN LATERAL (
    SELECT r.* FROM public.loyalty_cycle_rewards r
    WHERE r.membership_id=v_membership_id AND r.cycle_position=g.slot AND r.status<>'released'
    ORDER BY r.abs_seq DESC LIMIT 1
  ) r ON TRUE
  LEFT JOIN public.orders o ON o.id=r.order_id;

  v_email_submitted := EXISTS (SELECT 1 FROM public.newsletter_subscribers ns WHERE LOWER(BTRIM(ns.email))=v_email);
  v_email_used := EXISTS (SELECT 1 FROM public.orders o WHERE
    (o.auth_user_id=v_uid OR (o.auth_user_id IS NULL AND LOWER(BTRIM(o.customer_email))=v_email))
    AND o.email_discount_amount>0)
    OR EXISTS (SELECT 1 FROM public.discount_usage du
      JOIN public.discount_rules dr ON dr.id=du.discount_rule_id
      WHERE LOWER(BTRIM(du.customer_email))=v_email AND dr.rule_type='email_auto');
  v_email_eligible := v_email_submitted AND NOT v_email_used AND EXISTS (
    SELECT 1 FROM public.discount_rules dr WHERE dr.rule_type='email_auto' AND dr.is_active=TRUE
    AND (dr.starts_at IS NULL OR dr.starts_at<=NOW()) AND (dr.ends_at IS NULL OR dr.ends_at>=NOW())
    AND (dr.max_uses IS NULL OR dr.uses_count<dr.max_uses));
  IF EXISTS (SELECT 1 FROM public.discount_rules dr WHERE dr.rule_type='email_auto' AND dr.is_active=TRUE) THEN
    SELECT dr.discount_percent INTO v_email_percent FROM public.discount_rules dr
    WHERE dr.rule_type='email_auto' AND dr.is_active=TRUE ORDER BY dr.discount_percent DESC LIMIT 1;
  END IF;

  RETURN jsonb_build_object(
    'profile',jsonb_build_object('id',v_uid,'email',v_email,'full_name',v_name,
      'phone',CASE WHEN v_customer.id IS NOT NULL THEN COALESCE(v_customer.phone,'') ELSE '' END,
      'governorate',CASE WHEN v_customer.id IS NOT NULL THEN COALESCE(v_customer.governorate,'') ELSE '' END,
      'city',CASE WHEN v_customer.id IS NOT NULL THEN COALESCE(v_customer.city,'') ELSE '' END,
      'created_at',v_user.created_at),
    'purchase_summary',jsonb_build_object('completed_purchases',v_completed,'total_orders',jsonb_array_length(v_orders)),
    'loyalty',jsonb_build_object(
      'target_purchases',5,'completed_purchases',v_completed,'qualifying_purchases',v_completed,
      'progress_in_cycle',v_progress,'purchases_remaining',5-v_progress,
      'in_flight_purchases',(SELECT COUNT(*)::INTEGER FROM public.orders o WHERE
        (o.auth_user_id=v_uid OR (o.auth_user_id IS NULL AND LOWER(BTRIM(o.customer_email))=v_email))
        AND o.status NOT IN ('delivered','cancelled','refused')),
      'next_order_seq',v_next_seq,'next_order_in_cycle',v_next_position,
      'next_reward',jsonb_build_object(
        'reward_type',public.loyalty_position_type(v_next_position),
        'label',public.loyalty_position_label(v_next_position),'target_order',v_next_position,
        'target_seq',v_next_seq,'orders_remaining',5-v_progress,'available',v_next_available,
        'percent',public.loyalty_position_percent(v_next_position)),
      'milestones',v_milestones,'rewards',v_rewards),
    'discounts',jsonb_build_object(
      'loyalty_target_purchases',5,'loyalty_discount_percent',public.loyalty_position_percent(v_next_position),
      'loyalty_discount_eligible',v_next_available,'purchases_until_loyalty_discount',5-v_progress,
      'email_discount_percent',v_email_percent,'email_submitted',v_email_submitted,
      'email_discount_used',v_email_used,'email_discount_eligible',v_email_eligible,
      'both_eligible_non_stacking',TRUE,
      'effective_discount_percent',CASE WHEN v_next_available THEN public.loyalty_position_percent(v_next_position)
        WHEN v_email_eligible THEN v_email_percent ELSE 0 END),
    'orders',v_orders);
END;
$$;
REVOKE ALL ON FUNCTION public.get_customer_account_overview() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_customer_account_overview() TO authenticated, service_role;

-- Fixed, read-only programme preview used by the console. There is no editable
-- programme version or free-pair setting behind this response.
CREATE OR REPLACE FUNCTION public.loyalty_program_preview()
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'cycle_length',5,
    'milestones',jsonb_agg(jsonb_build_object(
      'slot',g.slot,'reward_type',public.loyalty_position_type(g.slot),
      'label',public.loyalty_position_label(g.slot),'percent',public.loyalty_position_percent(g.slot)
    ) ORDER BY g.slot),
    'effective_from',NULL
  ) FROM generate_series(1,5) AS g(slot);
$$;
REVOKE ALL ON FUNCTION public.loyalty_program_preview() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loyalty_program_preview() TO anon, authenticated, service_role;

-- Staff customer snapshot, keyed by the same normalized email as the customer
-- account so guest popup cards and registered accounts share one ledger.
CREATE OR REPLACE FUNCTION public.admin_customer_profile(p_auth_user_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, auth, pg_temp AS $$
DECLARE
  v_user RECORD;
  v_customer public.customers%ROWTYPE;
  v_email TEXT;
  v_benefit JSONB;
  v_orders JSONB;
  v_rewards JSONB;
  v_completed INTEGER;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Unauthorized: Admin access required.'; END IF;
  SELECT id,LOWER(BTRIM(email)) AS email,raw_user_meta_data,created_at INTO v_user
  FROM auth.users WHERE id=p_auth_user_id AND deleted_at IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_email := v_user.email;
  SELECT * INTO v_customer FROM public.customers c WHERE c.auth_user_id=p_auth_user_id
    OR (c.auth_user_id IS NULL AND LOWER(BTRIM(c.email))=v_email)
  ORDER BY (c.auth_user_id=p_auth_user_id) DESC,c.updated_at DESC LIMIT 1;
  v_benefit := public.loyalty_cycle_benefit(p_auth_user_id,v_email);
  v_completed := COALESCE((v_benefit->>'completed')::INTEGER,0);
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'order_id',o.id,'order_reference',o.order_reference,'status',o.status,
    'payment_status',o.payment_status,'total_amount',o.total_amount,'loyalty_seq',o.loyalty_seq,
    'loyalty_model',o.loyalty_model,
    'loyalty_discount_amount',o.loyalty_discount_amount,'loyalty_discount_percent',o.loyalty_discount_percent,
    'created_at',o.created_at) ORDER BY o.created_at DESC),'[]'::jsonb) INTO v_orders
  FROM public.orders o WHERE o.auth_user_id=p_auth_user_id
    OR (o.auth_user_id IS NULL AND LOWER(BTRIM(o.customer_email))=v_email);
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id',r.id,'reward_type',public.loyalty_position_type(r.cycle_position),
    'label',public.loyalty_position_label(r.cycle_position),'status',r.status,
    'milestone_seq',r.abs_seq,'cycle_position',r.cycle_position,
    'order_reference',o.order_reference,'discount_amount',r.discount_amount,'created_at',r.created_at
  ) ORDER BY r.abs_seq DESC,r.created_at DESC),'[]'::jsonb) INTO v_rewards
  FROM public.loyalty_cycle_rewards r
  JOIN public.loyalty_memberships m ON m.id=r.membership_id
  LEFT JOIN public.orders o ON o.id=r.order_id
  WHERE m.auth_user_id=p_auth_user_id OR m.email=v_email;
  RETURN jsonb_build_object(
    'profile',jsonb_build_object('auth_user_id',v_user.id,'email',v_email,
      'full_name',COALESCE(NULLIF(BTRIM(COALESCE(v_customer.full_name,'')),''),
        NULLIF(BTRIM(COALESCE(v_user.raw_user_meta_data->>'full_name','')),''),''),
      'phone',COALESCE(v_customer.phone,''),'address',COALESCE(v_customer.address,''),
      'city',COALESCE(v_customer.city,''),'governorate',COALESCE(v_customer.governorate,''),
      'created_at',v_user.created_at),
    'metrics',jsonb_build_object(
      'total_orders',(SELECT COUNT(*)::INTEGER FROM public.orders o WHERE o.auth_user_id=p_auth_user_id
        OR (o.auth_user_id IS NULL AND LOWER(BTRIM(o.customer_email))=v_email)),
      'delivered_orders',(SELECT COUNT(*)::INTEGER FROM public.orders o WHERE
        (o.auth_user_id=p_auth_user_id OR (o.auth_user_id IS NULL AND LOWER(BTRIM(o.customer_email))=v_email))
        AND o.status='delivered'),
      'total_spend',(SELECT COALESCE(SUM(o.total_amount),0) FROM public.orders o WHERE
        (o.auth_user_id=p_auth_user_id OR (o.auth_user_id IS NULL AND LOWER(BTRIM(o.customer_email))=v_email))
        AND o.status NOT IN ('cancelled','refused')),
      'average_order_value',(SELECT COALESCE(AVG(o.total_amount),0) FROM public.orders o WHERE
        (o.auth_user_id=p_auth_user_id OR (o.auth_user_id IS NULL AND LOWER(BTRIM(o.customer_email))=v_email))
        AND o.status NOT IN ('cancelled','refused')),
      'last_order_at',(SELECT MAX(o.created_at) FROM public.orders o WHERE o.auth_user_id=p_auth_user_id
        OR (o.auth_user_id IS NULL AND LOWER(BTRIM(o.customer_email))=v_email))),
    'loyalty',jsonb_build_object('cycle_length',5,'qualifying_purchases',v_completed,
      'progress_in_cycle',MOD(v_completed,5),'cycle_number',(v_completed/5)+1,
      'next_reward_type',public.loyalty_position_type(NULLIF(v_benefit->>'cycle_position','')::INTEGER),
      'next_reward_percent',public.loyalty_position_percent(NULLIF(v_benefit->>'cycle_position','')::INTEGER),
      'next_reward_available',COALESCE((v_benefit->>'next_reward_available')::BOOLEAN,FALSE),
      'rewards',v_rewards),
    'orders',v_orders);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_customer_profile(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_customer_profile(UUID) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
