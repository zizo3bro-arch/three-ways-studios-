import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { QuoteDiscountLines } from '../components/shop/QuoteDiscountLines';
import { useCart } from '../context/CartContext';
import { useCustomerAuth } from '../context/CustomerAuthContext';
import { createCodOrder, isVariantId, quoteCodOrder, subscribeNewsletter } from '../lib/api';
import { normalizePhone, validateDeliveryDetails } from '../lib/checkoutValidation';
import { EGYPTIAN_GOVERNORATES, formatEGP } from '../lib/format';
import { LOYALTY_LADDER_THEN } from '../lib/loyalty';
import { refreshCatalog } from '../hooks/useCatalog';
import type { QuoteResponse } from '../types/database';

type QuoteInput = Parameters<typeof quoteCodOrder>[0];
type CheckedQuote = { input: QuoteInput; quote: QuoteResponse | null; error: string | null };
type CheckoutAttempt = { bag: string; id: string };
const CHECKOUT_ATTEMPT_KEY = 'tws_cod_checkout_v1';
/** Maps validation field keys to the checkout form's `name` attributes. */
const FIELD_NAMES: Record<string, string> = {
  fullName: 'full_name',
  phone: 'phone',
  email: 'email',
  governorate: 'governorate',
  city: 'city',
  address: 'address',
};

export function CheckoutPage() {
  const { items, subtotal, clearCart, syncItemStock } = useCart();
  const { customer } = useCustomerAuth();
  const navigate = useNavigate();
  const [fullNameInput, setFullNameInput] = useState(() => customer?.fullName ?? '');
  const [email, setEmail] = useState(() => customer?.email ?? '');
  const [phoneInput, setPhoneInput] = useState('');
  const [governorate, setGovernorate] = useState('Cairo');
  const [cityInput, setCityInput] = useState('');
  const [addressInput, setAddressInput] = useState('');
  const prefilledFor = useRef<string | null>(customer?.id ?? null);
  useEffect(() => {
    if (!customer || prefilledFor.current === customer.id) return;
    prefilledFor.current = customer.id;
    if (!fullNameInput && customer.fullName) setFullNameInput(customer.fullName);
    if (!email && customer.email) setEmail(customer.email);
  }, [customer, fullNameInput, email]);

  const [promo, setPromo] = useState('');
  const [applied, setApplied] = useState('');
  const [emailDiscountPending, setEmailDiscountPending] = useState(false);
  const [emailDiscountNote, setEmailDiscountNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [payment, setPayment] = useState<'COD'>('COD');
  const [attempt, setAttempt] = useState(0);
  const [checked, setChecked] = useState<CheckedQuote>();
  const [submitting, setSubmitting] = useState(false);
  const writing = useRef(false);
  const checkoutAttempt = useRef<CheckoutAttempt | null>(null);
  const [notice, setNotice] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const clearFieldError = (field: string) =>
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });

  // Only quote inputs enter the key. Syncing a price or stock limit must not
  // start a quote loop; stale responses must never enable the submit button.
  const key = JSON.stringify({
    items: items.map(({ variant_id, quantity }) => ({ variant_id, quantity })),
    email: email.trim(),
    promoCode: applied,
  });
  // Include customer?.id and attempt so signing in/out or retrying refreshes the server quote.
  const input = useMemo<QuoteInput>(() => JSON.parse(key), [key, attempt, customer?.id]);
  const empty = items.length === 0;
  useEffect(() => {
    if (empty) return;
    let current = true;
    const timer = window.setTimeout(async () => {
      const result = await quoteCodOrder(input);
      if (!current) return;
      setChecked({ input, ...result });
      if (result.quote) {
        syncItemStock(result.quote.items);
      }
    }, 220);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [input, empty, syncItemStock]);

  const currentCheck = checked?.input === input ? checked : undefined;
  const quote = currentCheck?.quote;
  const quoteError = currentCheck?.error;
  const verifiedQuote = quote?.valid && !quote.promo_error ? quote : null;
  const fullName = fullNameInput.trim();
  const phone = normalizePhone(phoneInput);
  const city = cityInput.trim();
  const address = addressInput.trim();
  const validEmail = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(input.email);
  const detailsComplete =
    fullName.length >= 3 &&
    /^01[0125]\d{8}$/.test(phone) &&
    validEmail &&
    EGYPTIAN_GOVERNORATES.includes(governorate) &&
    city.length >= 2 &&
    address.length >= 10;

  function retryQuote() {
    setNotice('');
    setAttempt((n) => n + 1);
  }

  async function unlockEmailDiscount() {
    if (emailDiscountPending) return;
    setEmailDiscountNote(null);
    if (!validEmail) {
      setEmailDiscountNote({ ok: false, text: 'Enter your email address first to unlock the separate email discount.' });
      return;
    }
    setEmailDiscountPending(true);
    const result = await subscribeNewsletter(input.email);
    setEmailDiscountPending(false);
    if (!result.ok) {
      setEmailDiscountNote({ ok: false, text: result.message });
      return;
    }
    setEmailDiscountNote({
      ok: true,
      text: result.alreadySubscribed
        ? 'Email confirmed on the studio list. Verifying eligibility…'
        : 'Email discount unlocked — updating your total…',
    });
    retryQuote();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (writing.current) return;

    // Phase 2: validate every required field on click. If anything is missing
    // or invalid, prevent submission, keep the checkout section open, scroll to
    // and focus the first invalid field, and highlight it with an inline error.
    // Entered information is never cleared or reset.
    const errors = validateDeliveryDetails({
      fullName: fullNameInput,
      phone: phoneInput,
      email: input.email,
      governorate,
      city: cityInput,
      address: addressInput,
    });
    setFieldErrors(errors);
    const firstField = Object.keys(errors)[0];
    if (firstField) {
      const node = event.currentTarget.querySelector<HTMLElement>(
        `[name="${FIELD_NAMES[firstField]}"]`
      );
      if (node) {
        node.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const focusable = node as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
        window.setTimeout(() => focusable.focus({ preventScroll: true }), 280);
      }
      return;
    }
    setFieldErrors({});

    if (!verifiedQuote || payment !== 'COD') return;
    const data = new FormData(event.currentTarget);
    if (data.get('payment_method') !== 'COD') return;

    // Keep the same request ID for retries of this bag + reward selection,
    // including a refresh after an interrupted response.
    const bag = JSON.stringify({
      items: input.items,
      customer: customer?.id ?? 'guest',
    });
    if (checkoutAttempt.current?.bag !== bag) {
      let saved: CheckoutAttempt | null = null;
      try {
        saved = JSON.parse(sessionStorage.getItem(CHECKOUT_ATTEMPT_KEY) || 'null');
      } catch {
        // Storage may be disabled. The in-memory attempt still works.
      }
      if (saved?.bag === bag && typeof saved.id === 'string' && isVariantId(saved.id)) {
        checkoutAttempt.current = saved;
      } else {
        if (!globalThis.crypto?.randomUUID) {
          setNotice('Open checkout over a secure connection and try again.');
          return;
        }
        checkoutAttempt.current = { bag, id: crypto.randomUUID() };
        try {
          sessionStorage.setItem(CHECKOUT_ATTEMPT_KEY, JSON.stringify(checkoutAttempt.current));
        } catch {
          // Keep the request ID in memory.
        }
      }
    }

    writing.current = true;
    setSubmitting(true);
    setNotice('');
    const { order, error, refreshQuote } = await createCodOrder({
      fullName,
      email: input.email,
      phone,
      city,
      address,
      governorate,
      notes: String(data.get('notes') || ''),
      paymentMethod: payment,
      items: input.items,
      promoCode: input.promoCode,
      checkoutRequestId: checkoutAttempt.current.id,
    });
    if (!order || error) {
      writing.current = false;
      setSubmitting(false);
      setNotice(error || 'Order not confirmed. Your bag has been kept.');
      if (refreshQuote) setAttempt((n) => n + 1);
      return;
    }
    try {
      sessionStorage.removeItem(CHECKOUT_ATTEMPT_KEY);
    } catch {
      // The order is already saved.
    }
    // Diagnostic only — no customer data, no order contents. `createCodOrder`
    // already fired the email trigger from the RPC response; this line proves
    // the UI reached the success branch so a missing trigger can be told apart
    // from a missing success branch in the browser console.
    try {
      console.info('[tws:checkout] order-confirmed', { orderTag: order.order_id.slice(0, 8) });
    } catch {
      // logging must never affect checkout
    }
    clearCart();
    void refreshCatalog();
    // Pass only the lookup email; even a refresh or forged sessionStorage receipt
    // cannot render a confirmation without an actual database lookup.
    navigate(`/order-confirmation/${encodeURIComponent(order.order_reference)}`, {
      replace: true,
      state: { email: order.customer_email },
    });
  }
  if (empty)
    return (
      <section className="empty-state">
        <h1>Your bag is empty</h1>
        <Link to="/shop" className="tws-pill">
          Back to shop <ArrowRight />
        </Link>
      </section>
    );
  return (
    <section className="page-width checkout-page">
      <header className="cart-heading">
        <h1>Checkout</h1>
        <Link className="text-action" to="/cart">
          Edit cart <ArrowRight />
        </Link>
      </header>
      <form onSubmit={submit} className="checkout-spread" noValidate>
        <fieldset disabled={submitting} className="checkout-fields">
          <legend className="section-label">Delivery details</legend>
          <div className="field-grid">
            <label>
              Full name
              <input
                name="full_name"
                value={fullNameInput}
                onChange={(e) => {
                  setFullNameInput(e.target.value);
                  clearFieldError('fullName');
                }}
                autoComplete="name"
                required
                minLength={3}
                className={fieldErrors.fullName ? 'is-invalid' : undefined}
                placeholder="Recipient’s full name"
              />
              {fieldErrors.fullName ? (
                <p className="field-error" role="alert">
                  {fieldErrors.fullName}
                </p>
              ) : null}
            </label>
            <label>
              Phone number
              <input
                type="tel"
                name="phone"
                value={phoneInput}
                onChange={(e) => {
                  setPhoneInput(e.target.value);
                  clearFieldError('phone');
                }}
                autoComplete="tel"
                required
                className={fieldErrors.phone ? 'is-invalid' : undefined}
                placeholder="01x xxxx xxxx"
              />
              {fieldErrors.phone ? (
                <p className="field-error" role="alert">
                  {fieldErrors.phone}
                </p>
              ) : null}
            </label>
            <label className="field-wide">
              Email address
              <input
                type="email"
                name="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setEmailDiscountNote(null);
                  clearFieldError('email');
                }}
                autoComplete="email"
                required
                className={fieldErrors.email ? 'is-invalid' : undefined}
                placeholder="you@example.com"
              />
              {fieldErrors.email ? (
                <p className="field-error" role="alert">
                  {fieldErrors.email}
                </p>
              ) : null}
            </label>
            <label>
              Governorate
              <select
                name="governorate"
                value={governorate}
                onChange={(e) => {
                  setGovernorate(e.target.value);
                  clearFieldError('governorate');
                }}
                autoComplete="address-level1"
                required
                className={fieldErrors.governorate ? 'is-invalid' : undefined}
              >
                {EGYPTIAN_GOVERNORATES.map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
              {fieldErrors.governorate ? (
                <p className="field-error" role="alert">
                  {fieldErrors.governorate}
                </p>
              ) : null}
            </label>
            <label>
              City / district
              <input
                name="city"
                value={cityInput}
                onChange={(e) => {
                  setCityInput(e.target.value);
                  clearFieldError('city');
                }}
                autoComplete="address-level2"
                minLength={2}
                required
                className={fieldErrors.city ? 'is-invalid' : undefined}
                placeholder="City or district"
              />
              {fieldErrors.city ? (
                <p className="field-error" role="alert">
                  {fieldErrors.city}
                </p>
              ) : null}
            </label>
            <label className="field-wide">
              Complete address
              <textarea
                name="address"
                value={addressInput}
                onChange={(e) => {
                  setAddressInput(e.target.value);
                  clearFieldError('address');
                }}
                autoComplete="street-address"
                rows={2}
                required
                minLength={10}
                className={fieldErrors.address ? 'is-invalid' : undefined}
                placeholder="Street, building, floor and apartment"
              />
              {fieldErrors.address ? (
                <p className="field-error" role="alert">
                  {fieldErrors.address}
                </p>
              ) : null}
            </label>
            <label className="field-wide">
              Courier notes (optional)
              <input name="notes" placeholder="Delivery instructions" />
            </label>
          </div>
          <fieldset className="payment-options">
            <legend className="section-label">Payment method</legend>
            <label className="cod-row">
              <input
                type="radio"
                name="payment_method"
                value="COD"
                checked={payment === 'COD'}
                onChange={() => setPayment('COD')}
                required
              />
              <span>
                Cash on delivery<small>Pay the courier in cash when your order arrives.</small>
              </span>
            </label>
          </fieldset>
        </fieldset>
        <div className="checkout-summary">
          <h2 className="section-label">Order summary</h2>
          <ul>
            {items.map((i) => (
              <li key={i.variant_id}>
                <Link to={`/product/${i.product_slug}`} aria-label={`View ${i.product_name}`}>
                  {i.product_image && <img src={i.product_image} alt="" />}
                </Link>
                <div>
                  <h3>{i.product_name}</h3>
                  <small>
                    Size: {i.size_name} · {i.color_name} · Qty: {i.quantity}
                  </small>
                </div>
                <p>{formatEGP(i.unit_price * i.quantity)}</p>
              </li>
            ))}
          </ul>

          {/* The card reward is priced and reserved by PostgreSQL. EMAIL10 is
              a separate newsletter benefit and never stacks with it. */}
          <div className="mb-5 border-y border-ink/16 py-3.5" data-testid="checkout-discount-box">
            <p className="option-label">Loyalty Card &amp; Email Discount</p>
            {verifiedQuote?.loyalty_discount_applied ? (
              <p className="mt-1.5 text-[0.88rem] leading-relaxed text-ink-soft">
                <strong className="text-crimson">
                  {verifiedQuote.loyalty_discount_percent ?? 10}% off the entire order
                </strong>
                {verifiedQuote.loyalty_order_in_cycle
                  ? ` · position ${verifiedQuote.loyalty_order_in_cycle} of 5 on your card.`
                  : '.'}{' '}
                One card reward per order; rewards never stack.
              </p>
            ) : verifiedQuote?.email_discount_applied ? (
              <p className="mt-1.5 text-[0.88rem] leading-relaxed text-ink-soft">
                <strong className="text-crimson">Email Discount applied</strong> for{' '}
                {input.email.toLowerCase()}. It does not stack with a Loyalty Card reward.
              </p>
            ) : verifiedQuote?.email_discount_already_used ? (
              <p className="mt-1.5 text-[0.88rem] leading-relaxed text-ink-soft">
                The one-time Email Discount has already been used for this email address.
              </p>
            ) : (
              <div className="mt-1.5">
                <p className="text-[0.86rem] leading-relaxed text-ink-soft">
                  Join the Loyalty Card for {LOYALTY_LADDER_THEN}
                  You can also subscribe separately for the one-time Email Discount.
                </p>
                <button
                  type="button"
                  disabled={submitting || emailDiscountPending}
                  onClick={() => void unlockEmailDiscount()}
                  className="text-action mt-2 inline-block"
                >
                  {emailDiscountPending ? 'Applying…' : 'Submit email for 10% discount'}
                </button>
              </div>
            )}
            {verifiedQuote?.loyalty_membership_active && !verifiedQuote.loyalty_discount_applied ? (
              <p className="mt-1.5 text-[0.88rem] leading-relaxed text-ink-soft">
                Your next card reward is reserved for another order. No additional loyalty discount
                is applied to this order.
              </p>
            ) : null}
            {emailDiscountNote ? (
              <p className="form-note" role={emailDiscountNote.ok ? 'status' : 'alert'}>
                {emailDiscountNote.text}
              </p>
            ) : null}
          </div>

          <label htmlFor="promo-code" className="option-label">
            Promo code
          </label>
          <div className="promo-row">
            <input
              id="promo-code"
              value={promo}
              disabled={submitting}
              onChange={(e) => setPromo(e.target.value)}
              placeholder="Enter code"
            />
            <button
              type="button"
              disabled={submitting}
              className="text-action"
              onClick={() => {
                const code = promo.trim().toUpperCase();
                if (code === applied) retryQuote();
                else setApplied(code);
              }}
            >
              Apply
            </button>
          </div>
          {applied && (
            <p className="form-note" role={quote?.promo_error ? 'alert' : undefined}>
              {quote?.promo_error || applied}{' '}
              <button
                type="button"
                disabled={submitting}
                className="text-action"
                onClick={() => {
                  setPromo('');
                  setApplied('');
                }}
              >
                Remove code
              </button>
            </p>
          )}
          <dl className="cart-totals">
            <div>
              <dt>Subtotal</dt>
              <dd>{formatEGP(quote?.subtotal ?? subtotal)}</dd>
            </div>
            <div>
              <dt>Shipping</dt>
              <dd>
                {verifiedQuote?.shipping_cost === undefined
                  ? 'Awaiting quote'
                  : verifiedQuote.shipping_cost === 0
                    ? 'Included'
                    : formatEGP(verifiedQuote.shipping_cost)}
              </dd>
            </div>
            <QuoteDiscountLines quote={verifiedQuote} />
            <div className="cart-total">
              <dt>Total</dt>
              <dd>{verifiedQuote ? formatEGP(verifiedQuote.final_total) : '—'}</dd>
            </div>
          </dl>
          {quoteError || (quote && !quote.valid) ? (
            <p role="alert" className="form-note">
              {quoteError ? `Could not verify this bag: ${quoteError}` : quote?.stock_errors.join(' ')}{' '}
              <button type="button" className="text-action" disabled={submitting} onClick={retryQuote}>
                Retry
              </button>
              {quote && !quote.valid && (
                <>
                  {' '}
                  <Link className="text-action" to="/cart">
                    Edit cart
                  </Link>
                </>
              )}
            </p>
          ) : !quote ? (
            <p role="status" className="form-note">
              Verifying inventory and total…
            </p>
          ) : verifiedQuote && !detailsComplete ? (
            <p className="form-note">Complete your delivery details to confirm.</p>
          ) : null}
          {notice && (
            <p role="alert" className="form-note">
              {notice}
            </p>
          )}
          <button type="submit" className="tws-pill wide-action" disabled={submitting}>
            {submitting ? 'Confirming…' : 'Confirm order'} <ArrowRight />
          </button>
        </div>
      </form>
    </section>
  );
}
