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

/** The four values every surface must show for a loyalty discount, taken
 * straight from the server's quote or saved order — never recomputed in the
 * browser. Returns null when no loyalty discount applies (guest, inactive
 * card, or a reward already reserved for another order), so a surface can
 * never invent or double-show a discount. */
export interface LoyaltyDiscountLine {
  /** Original subtotal before any discount. */
  subtotal: number;
  /** The server's loyalty discount percentage (10/15/20/25/30). */
  discountPercent: number;
  /** The server's discount amount in EGP. */
  discountAmount: number;
  /** The final amount payable after the discount. */
  finalAmount: number;
}

export function loyaltyDiscountLine(source: {
  subtotal: number;
  loyalty_discount_applied?: boolean;
  loyalty_discount_percent?: number;
  loyalty_discount_amount?: number;
  /** Quotes carry `final_total`; saved orders carry `total_amount`. */
  final_total?: number;
  total_amount?: number;
}): LoyaltyDiscountLine | null {
  const percent = Math.max(0, Math.round(source.loyalty_discount_percent ?? 0));
  const amount = Math.max(0, Number(source.loyalty_discount_amount ?? 0));
  // A quote flags application explicitly; a saved order implies it through a
  // positive stored discount amount.
  const applied = source.loyalty_discount_applied ?? amount > 0;
  if (!applied || percent <= 0 || amount <= 0) return null;
  return {
    subtotal: source.subtotal,
    discountPercent: percent,
    discountAmount: amount,
    finalAmount: source.final_total ?? source.total_amount ?? source.subtotal,
  };
}
