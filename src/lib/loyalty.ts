/**
 * The approved Loyalty Card ladder: 10% → 15% → 20% → 25% → 30%, then repeat.
 *
 * The server is authoritative: `public.loyalty_position_percent()` prices every
 * quotation and every saved order, and every reward label the account page
 * renders comes from `public.loyalty_position_label()`. This module only
 * mirrors the same fixed ladder for static storefront copy (the sign-in ladder,
 * the card captions, the checkout invitation) so no screen can drift from the
 * database again.
 */
export const LOYALTY_CYCLE_LENGTH = 5;

/** Position 1..5 → whole-order percentage. Order matters. */
export const LOYALTY_LADDER_PERCENTS = [10, 15, 20, 25, 30] as const;

/** Position 1 is the registration/first-order reward. */
export const LOYALTY_FIRST_ORDER_PERCENT = LOYALTY_LADDER_PERCENTS[0];

/** `10% / 15% / 20% / 25% / 30%` — used in the signed-out account lede. */
export const LOYALTY_LADDER_SLASH = LOYALTY_LADDER_PERCENTS.map((percent) => `${percent}%`).join(' / ');

/** `10%, then 15% / 20% / 25% / 30%` — the shorter checkout invitation. */
export const LOYALTY_LADDER_THEN = `${LOYALTY_FIRST_ORDER_PERCENT}% off your first order, then ${LOYALTY_LADDER_PERCENTS.slice(1)
  .map((percent) => `${percent}%`)
  .join(' / ')}.`;

/** Percentage for a 1-based position inside the cycle (any absolute sequence). */
export function loyaltyPercentForPosition(position: number): number {
  if (!Number.isFinite(position) || position < 1) return 0;
  return LOYALTY_LADDER_PERCENTS[(Math.round(position) - 1) % LOYALTY_CYCLE_LENGTH];
}

export interface LoyaltyLadderStep {
  /** 1-based position inside the cycle. */
  position: number;
  percent: number;
  /** `Order 1` … `Order 5` — the same language the account ladder uses. */
  label: string;
  /** `10% off` … `30% off`. */
  reward: string;
}

export const LOYALTY_LADDER_STEPS: LoyaltyLadderStep[] = LOYALTY_LADDER_PERCENTS.map(
  (percent, index) => ({
    position: index + 1,
    percent,
    label: `Order ${index + 1}`,
    reward: `${percent}% off`,
  })
);
