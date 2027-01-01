import { formatEGP } from '../../lib/format';
import { loyaltyDiscountLine } from '../../lib/loyalty';
import type { QuoteResponse } from '../../types/database';

/**
 * The server's discount lines, rendered identically in the shopping cart and
 * the checkout order summary. Every amount comes straight from the backend's
 * `quote_cod_order` response, so the two surfaces can never show different
 * loyalty discount percentages or amounts.
 */
export function QuoteDiscountLines({ quote }: { quote: QuoteResponse | null }) {
  if (!quote) return null;
  const loyalty = loyaltyDiscountLine(quote);
  return (
    <>
      {loyalty ? (
        <div>
          <dt>
            Loyalty Card reward - position {quote.loyalty_order_in_cycle ?? 1} of 5 (
            {loyalty.discountPercent}% off)
          </dt>
          <dd>-{formatEGP(loyalty.discountAmount)}</dd>
        </div>
      ) : null}
      {quote.email_discount_amount > 0 ? (
        <div>
          <dt>Email discount ({quote.email_discount_percent}%)</dt>
          <dd>-{formatEGP(quote.email_discount_amount)}</dd>
        </div>
      ) : null}
      {quote.promo_discount_amount > 0 ? (
        <div>
          <dt>Promo discount</dt>
          <dd>-{formatEGP(quote.promo_discount_amount)}</dd>
        </div>
      ) : null}
    </>
  );
}
