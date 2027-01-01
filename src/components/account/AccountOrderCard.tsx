import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { formatEGP } from '../../lib/format';
import { loyaltyDiscountLine } from '../../lib/loyalty';
import { resolveTrackingStage } from '../../lib/orderTracking';
import type { CustomerOrderHistoryItem } from '../../types/database';

const STEPS = ['Accepted', 'Preparing', 'Ready', 'On the way', 'Delivered'];

function formatDate(value: string) {
  return new Date(value).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * One order, at a glance: number, date, status chip, total and a plain-language
 * timeline. A delivered order counts toward the loyalty card only after its
 * COD payment has also been confirmed.
 */
export function AccountOrderCard({
  order,
  email,
  onNavigate,
}: {
  order: CustomerOrderHistoryItem;
  email: string;
  onNavigate?: () => void;
}) {
  const stage = resolveTrackingStage(order.status, order.tracking);
  const cancelled = stage.is_cancelled;
  const delivered = stage.is_completed && !cancelled;
  const paymentConfirmed = ['confirmed', 'collected', 'paid'].includes(order.payment_status ?? '');
  const cycleReward = order.loyalty_model === 'cycle'
    && order.loyalty_order_seq != null
    && (order.loyalty_discount_amount ?? 0) > 0;
  const historicalLoyalty = order.loyalty_model === 'legacy'
    || (order.loyalty_model !== 'cycle' && (order.loyalty_order_seq != null || (order.loyalty_discount_amount ?? 0) > 0));
  const completed = order.is_completed ?? (delivered && paymentConfirmed);
  const countsForLoyalty = Boolean(completed && paymentConfirmed && cycleReward);
  const refunded = order.payment_status === 'refunded';
  const completionDenied = delivered && paymentConfirmed && order.is_completed === false;
  const reached = delivered ? 5 : cancelled ? Math.min(stage.step, 4) : stage.step;
  const loyalty = loyaltyDiscountLine(order);

  return (
    <li className="ord-card" data-testid="purchase-history-item" data-status={stage.code}>
      <div className="ord-card-top">
        <div className="min-w-0">
          <p className="ord-ref">{order.order_reference}</p>
          <p className="ord-date">{formatDate(order.created_at)}</p>
        </div>
        <div className="ord-card-right">
          <span
            className={`ord-chip${cancelled ? ' is-cancelled' : delivered ? ' is-done' : ''}`}
          >
            {stage.label}
          </span>
          <p className="ord-total">{formatEGP(order.total_amount)}</p>
        </div>
      </div>

      <ol className={`ord-steps${cancelled ? ' is-cancelled' : ''}`} aria-label="Order progress">
        {STEPS.map((label, index) => {
          const done = index < reached;
          const current = !cancelled && !delivered && index === reached - 1;
          return (
            <li
              key={label}
              className={done ? (current ? 'is-current' : 'is-done') : ''}
              aria-current={current ? 'step' : undefined}
            >
              <span className="ord-step-dot" aria-hidden="true" />
              <span className="ord-step-label">{label}</span>
            </li>
          );
        })}
      </ol>

      <ul className="ord-items">
        {order.items.map((item, idx) => (
          <li key={`${order.order_id}-${idx}`}>
            <span className="truncate">
              {item.product_name}
              <span className="ord-variant">
                {' '}
                {item.color_name} / {item.size_name} × {item.quantity}
              </span>
            </span>
            <span className="ord-line-total">{formatEGP(item.line_total)}</span>
          </li>
        ))}
      </ul>

      <dl className="ord-totals">
        <div>
          <dt>Subtotal</dt>
          <dd>{formatEGP(order.subtotal)}</dd>
        </div>
        {loyalty ? (
          <div>
            <dt>
              Loyalty Card reward - position {order.loyalty_order_in_cycle ?? 1} of 5 (
              {loyalty.discountPercent}% off)
            </dt>
            <dd>-{formatEGP(loyalty.discountAmount)}</dd>
          </div>
        ) : null}
        {order.shipping_cost !== undefined ? (
          <div>
            <dt>Delivery</dt>
            <dd>{order.shipping_cost === 0 ? 'Free' : formatEGP(order.shipping_cost)}</dd>
          </div>
        ) : null}
        <div className="ord-total-row">
          <dt>Total paid</dt>
          <dd>{formatEGP(order.total_amount)}</dd>
        </div>
      </dl>

      <div className="ord-card-foot">
        <span>
          {countsForLoyalty
            ? 'Counted toward your loyalty card'
            : cancelled
              ? 'Not counted toward your loyalty card'
              : refunded
                ? 'Not counted toward your loyalty card — refunded'
                : completionDenied
                  ? 'Not counted toward your loyalty card'
                  : historicalLoyalty
                  ? 'Historical order — not imported into the new card'
                  : delivered && paymentConfirmed
                    ? 'No card reward attached to this order'
                    : delivered
                      ? 'Counts once payment is confirmed'
                      : 'Counts once delivered and payment is confirmed'}
        </span>
        <Link
          to={`/order-confirmation/${encodeURIComponent(order.order_reference)}`}
          state={{ email }}
          onClick={onNavigate}
          className="ord-link"
        >
          Receipt
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </li>
  );
}
