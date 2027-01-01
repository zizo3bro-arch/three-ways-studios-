import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Award,
  CheckCircle2,
  ChevronDown,
  Eye,
  EyeOff,
  Heart,
  LogOut,
  PackageSearch,
  Percent,
  Trash2,
  UserRound,
} from 'lucide-react';
import { useCart } from '../../context/CartContext';
import { useCustomerAuth } from '../../context/CustomerAuthContext';
import { useLoyaltyPromo } from '../../context/LoyaltyPromoContext';
import { useWishlist } from '../../context/WishlistContext';
import { useCatalog } from '../../hooks/useCatalog';
import { useContentBlock } from '../../context/SiteSettingsContext';
import {
  activateLoyaltyMembership,
  fetchCustomerAccountOverview,
  subscribeNewsletter,
  trackOrder,
} from '../../lib/api';
import { formatEGP } from '../../lib/format';
import { LOYALTY_LADDER_SLASH, LOYALTY_LADDER_STEPS } from '../../lib/loyalty';
import type {
  CustomerAccountOverview,
  LoyaltyRewardType,
  TrackedOrderData,
} from '../../types/database';
import { OrderTrackingResult } from './OrderTrackingResult';
import { LoyaltyCard } from './LoyaltyCard';
import { AccountOrderCard } from './AccountOrderCard';

type LookupState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'found'; order: TrackedOrderData; email: string }
  | { status: 'missing'; message: string };

type AuthMode = 'register' | 'signin';

/** The merchant's fixed five-order ladder, used for plain-language copy. */
const LADDER: Array<{ order: number; label: string; reward: string }> = LOYALTY_LADDER_STEPS.map(
  (step) => ({ order: step.position, label: step.label, reward: step.reward })
);

interface CustomerAccountBodyProps {
  mode: 'panel' | 'page';
  active?: boolean;
  onNavigate?: () => void;
}

export function CustomerAccountBody({
  mode,
  active = true,
  onNavigate,
}: CustomerAccountBodyProps) {
  const loyaltyNote = useContentBlock(
    'account.loyalty_note',
    'Only delivered orders with confirmed payment count. Your next whole-order discount is shown below.'
  );
  const noOrdersCopy = useContentBlock('account.orders_empty', 'No orders yet.');
  const { subtotal, itemCount, openDrawer } = useCart();
  const {
    customer,
    loading: authLoading,
    available: authAvailable,
    signUp,
    signIn,
    signOut,
  } = useCustomerAuth();
  // Persistent card state: a real membership row, never a local click.
  const {
    memberActive,
    checking: membershipChecking,
    refresh: refreshMembership,
    markActivated,
  } = useLoyaltyPromo();
  const { isWishlisted, toggleWishlist } = useWishlist();
  const { products } = useCatalog();

  const [authMode, setAuthMode] = useState<AuthMode>('register');
  const [fullName, setFullName] = useState('');
  const [accountEmail, setAccountEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authPending, setAuthPending] = useState(false);
  const [authFeedback, setAuthFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [discountPending, setDiscountPending] = useState(false);
  const [discountNotice, setDiscountNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [activationPending, setActivationPending] = useState(false);
  const [activationNotice, setActivationNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const [overview, setOverview] = useState<CustomerAccountOverview | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [overviewEmpty, setOverviewEmpty] = useState(false);
  const overviewRequest = useRef(0);

  const [reference, setReference] = useState('');
  const [email, setEmail] = useState('');
  const [lookup, setLookup] = useState<LookupState>({ status: 'idle' });

  const saved = products.filter((product) => isWishlisted(product.id));

  const loadOverview = useCallback(async () => {
    if (!customer) {
      setOverview(null);
      setOverviewError(null);
      setOverviewEmpty(false);
      return;
    }
    const request = ++overviewRequest.current;
    setOverviewLoading(true);
    setOverviewError(null);
    const result = await fetchCustomerAccountOverview();
    // Ignore responses from a superseded request so a stale failure can never
    // overwrite a newer success.
    if (request !== overviewRequest.current) return;
    setOverviewLoading(false);
    if (result.error) {
      setOverviewError(result.error);
      setOverview(null);
      setOverviewEmpty(false);
      return;
    }
    if (result.empty || !result.overview) {
      // The request finished but produced no usable payload. Record it so the
      // UI shows a real empty state instead of an endless "loading" message.
      setOverviewEmpty(true);
      setOverview(null);
      return;
    }
    setOverviewEmpty(false);
    setOverview(result.overview);
  }, [customer]);

  useEffect(() => {
    if (!active) return;
    if (customer) {
      void loadOverview();
    } else {
      overviewRequest.current += 1;
      setOverviewLoading(false);
      setOverview(null);
      setOverviewError(null);
      setOverviewEmpty(false);
    }
  }, [active, customer, loadOverview]);

  // Loyalty progress advances after delivery and payment confirmation, which can
  // happen while the customer is looking at this page. Refresh on return-to-tab, on window focus
  // and on a slow poll so an open card updates without a manual reload.
  useEffect(() => {
    if (!active || !customer) return;
    const refresh = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadOverview();
    };
    const timer = window.setInterval(refresh, 25_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, customer, loadOverview]);

  // Hard safety net: a request that never settles must not strand the section
  // on "Checking your orders…" forever.
  useEffect(() => {
    if (!customer || !overviewLoading) return;
    const timer = window.setTimeout(() => {
      if (overview || overviewEmpty || overviewError) return;
      overviewRequest.current += 1;
      setOverviewLoading(false);
      setOverviewError('We could not load your rewards just now. Please refresh to try again.');
    }, 15000);
    return () => window.clearTimeout(timer);
  }, [customer, overviewLoading, overview, overviewEmpty, overviewError]);

  useEffect(() => {
    if (customer?.email) {
      setEmail((prev) => prev || customer.email);
    }
  }, [customer?.email]);

  const handleAuthSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (authPending) return;
    setAuthFeedback(null);

    if (authMode === 'register' && fullName.trim().length < 2) {
      setAuthFeedback({ ok: false, text: 'Enter your full name to create an account.' });
      return;
    }

    setAuthPending(true);
    if (authMode === 'register') {
      const result = await signUp({ fullName, email: accountEmail, password });
      setAuthPending(false);
      if (result.error) {
        setAuthFeedback({ ok: false, text: result.error });
        return;
      }
      setPassword('');
      if (result.needsEmailConfirmation) {
        setAuthFeedback({
          ok: true,
          text: `Account created for ${result.email ?? accountEmail.trim()}. Check your inbox to confirm your email, then sign in.`,
        });
        setAuthMode('signin');
      } else {
        setFullName('');
        setAccountEmail('');
        setAuthFeedback({ ok: true, text: 'Welcome to Three Ways Studios — your account is ready.' });
      }
      return;
    }

    const result = await signIn({ email: accountEmail, password });
    setAuthPending(false);
    if (result.error) {
      setAuthFeedback({ ok: false, text: result.error });
      return;
    }
    setPassword('');
    setAccountEmail('');
    setAuthFeedback(null);
  };

  const handleSignOut = async () => {
    setAuthFeedback(null);
    const result = await signOut();
    if (result.error) {
      setAuthFeedback({ ok: false, text: result.error });
    }
  };


  const handleEmailDiscountSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (discountPending) return;
    setDiscountNotice(null);
    const targetEmail = customer?.email.trim().toLowerCase() ?? '';
    if (!targetEmail) {
      setDiscountNotice({ ok: false, text: 'Enter a valid email address.' });
      return;
    }
    setDiscountPending(true);
    const result = await subscribeNewsletter(targetEmail);
    setDiscountPending(false);
    if (!result.ok) {
      setDiscountNotice({ ok: false, text: result.message });
      return;
    }
    await loadOverview();
    setDiscountNotice({
      ok: true,
      text: result.alreadySubscribed
        ? 'Email confirmed on the studio list. If unused, your Email Discount applies at checkout.'
        : 'Email Discount unlocked. It does not stack with a Loyalty Card reward.',
    });
  };

  /**
   * Registers the signed-in account's card. Registration normally creates the
   * membership automatically; this is the explicit fallback for an account whose
   * card is still missing, and it is the only place the storefront calls the
   * activation RPC now that the popup sends shoppers here.
   */
  const handleActivateCard = async () => {
    if (activationPending || !customer?.email) return;
    setActivationNotice(null);
    setActivationPending(true);
    const result = await activateLoyaltyMembership(customer.email);
    setActivationPending(false);
    if (!result.ok || !result.result) {
      setActivationNotice({
        ok: false,
        text: result.message || 'Your card could not be activated. Please try again.',
      });
      return;
    }
    markActivated();
    await refreshMembership();
    await loadOverview();
    setActivationNotice({
      ok: true,
      text: result.result.already_active
        ? 'Your Loyalty Card is already active.'
        : `Your Loyalty Card is active. Your next eligible order is ${result.result.next_position_percent}% off.`,
    });
  };

  const runLookup = async (event: React.FormEvent) => {
    event.preventDefault();
    const cleanRef = reference.trim();
    const cleanEmail = email.trim();
    if (cleanRef.length < 4 || !cleanEmail) {
      setLookup({
        status: 'missing',
        message: 'Enter your order number and the email used on the order.',
      });
      return;
    }
    setLookup({ status: 'loading' });
    const { order, error } = await trackOrder(cleanRef, cleanEmail);
    if (!order) {
      setLookup({
        status: 'missing',
        message: error ?? 'No order found for that order number and email.',
      });
      return;
    }
    setLookup({ status: 'found', order, email: cleanEmail });
  };

  const displayName = overview?.profile.full_name || customer?.fullName || '';
  const loyalty = overview?.loyalty;
  const discounts = overview?.discounts;
  const completedCount = overview?.purchase_summary.completed_purchases ?? 0;
  const orders = overview?.orders ?? [];
  const memberSince = overview?.profile.created_at || customer?.createdAt || null;

  // The server supplies both the completed count and the reward for the next
  // eligible order. Never infer a reward from a local completed-order counter.
  const progress = loyalty?.progress_in_cycle ?? 0;
  const nextReward = loyalty?.next_reward ?? null;
  const nextRewardType = nextReward?.reward_type ?? null;
  const nextRewardAvailable = nextReward?.available === true;
  const nextPercent = nextReward?.percent ?? null;
  const nextOrderInCycle = loyalty?.next_order_in_cycle ?? null;
  const hasLoyaltyCard = Boolean(loyalty && (
    loyalty.next_order_seq != null
    || (loyalty.rewards?.length ?? 0) > 0
    || (loyalty.completed_purchases ?? 0) > 0
  ));
  const remainingCopy = !hasLoyaltyCard
    ? 'Activate your loyalty card to start earning rewards.'
    : nextRewardAvailable && nextPercent
      ? `${5 - progress} ${5 - progress === 1 ? 'purchase' : 'purchases'} remaining in this cycle · Next eligible order: ${nextPercent}% off${nextOrderInCycle ? ` · order ${nextOrderInCycle} of 5` : ''}.`
      : 'Your next reward is reserved for an order already in progress.';

  return (
    <div className={mode === 'page' ? 'acct-body' : 'acct-body acct-body--panel'}>
      {/* ——— Signed out: member access ——— */}
      {!customer ? (
        <section className="acct-auth" aria-label="Member access">
          <div className="acct-auth-head">
            <p className="tws-eyebrow flex items-center gap-2 text-ink-soft">
              <UserRound className="h-4 w-4 text-crimson" strokeWidth={2} />
              {authLoading ? 'Checking your account…' : 'Member access'}
            </p>
            <h2 className="acct-title">
              Sign in to see your rewards card.
            </h2>
            <p className="acct-lede">
              Your card repeats {LOYALTY_LADDER_SLASH} off whole orders. Only delivered orders with confirmed payment count.
            </p>
          </div>

          {!authAvailable ? (
            <p className="acct-note">Account sign-in is unavailable while the studio connection is offline.</p>
          ) : (
            <div className="acct-auth-form">
              <div className="acct-switch" role="group" aria-label="Account mode">
                <button
                  type="button"
                  aria-pressed={authMode === 'register'}
                  onClick={() => {
                    setAuthMode('register');
                    setAuthFeedback(null);
                  }}
                >
                  Create account
                </button>
                <button
                  type="button"
                  aria-pressed={authMode === 'signin'}
                  onClick={() => {
                    setAuthMode('signin');
                    setAuthFeedback(null);
                  }}
                >
                  Sign in
                </button>
              </div>

              <form onSubmit={handleAuthSubmit} className="acct-form">
                {authMode === 'register' ? (
                  <label className="acct-field">
                    <span>Full name</span>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={120}
                      autoComplete="name"
                      value={fullName}
                      onChange={(event) => setFullName(event.target.value)}
                      placeholder="Your full name"
                      className="tws-field"
                    />
                  </label>
                ) : null}

                <label className="acct-field">
                  <span>Account email</span>
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={accountEmail}
                    onChange={(event) => setAccountEmail(event.target.value)}
                    placeholder="you@example.com"
                    className="tws-field"
                  />
                </label>

                <label className="acct-field">
                  <span>Password</span>
                  <span className="relative block">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={authMode === 'register' ? 8 : 1}
                      autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder={authMode === 'register' ? 'At least 8 characters' : 'Your password'}
                      className="tws-field pr-10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-0 top-1/2 -translate-y-1/2 p-2 text-ink-faint hover:text-crimson"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" strokeWidth={1.8} />
                      ) : (
                        <Eye className="h-4 w-4" strokeWidth={1.8} />
                      )}
                    </button>
                  </span>
                </label>

                {authFeedback ? (
                  <p
                    role={authFeedback.ok ? 'status' : 'alert'}
                    className={[
                      'acct-feedback',
                      authFeedback.ok ? 'is-ok' : 'is-error',
                    ].join(' ')}
                  >
                    {authFeedback.text}
                  </p>
                ) : null}

                <button type="submit" disabled={authPending} className="tws-pill h-12 w-full justify-center">
                  {authPending
                    ? authMode === 'register'
                      ? 'Creating account…'
                      : 'Signing in…'
                    : authMode === 'register'
                      ? 'Create account'
                      : 'Sign in'}
                  <ArrowRight className="h-4 w-4" strokeWidth={2} />
                </button>
              </form>
            </div>
          )}

          <ol className="acct-ladder acct-ladder--signout" aria-label="Loyalty milestones">
            {LADDER.map((step) => (
              <li key={step.order}>
                <span className="acct-ladder-num">{step.order}</span>
                <span className="acct-ladder-reward">{step.reward}</span>
              </li>
            ))}
          </ol>
        </section>
      ) : (
        <>
          {/* ——— 1. Account overview ——— */}
          <header className="acct-hero" data-testid="account-overview">
            <div className="min-w-0">
              <p className="tws-eyebrow text-crimson">
                {displayName ? 'Welcome back' : 'Your account'}
              </p>
              <h2 className="acct-title" data-testid="account-greeting">
                {displayName ? `Hello, ${displayName.split(' ')[0]}.` : 'Hello there.'}
              </h2>
              <p className="acct-meta">
                <span className="break-all">{customer.email}</span>
                {memberSince ? (
                  <>
                    <em>·</em>
                    <span>
                      Member since{' '}
                      {new Date(memberSince).toLocaleDateString('en-GB', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </span>
                  </>
                ) : null}
              </p>
            </div>
            <div className="acct-hero-actions">
              <Link to="/shop" onClick={onNavigate} className="tws-pill tws-pill--outline h-10">
                Shop
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              {mode === 'panel' ? (
                <Link to="/account" onClick={onNavigate} className="tws-pill h-10">
                  Full account view
                </Link>
              ) : null}
            </div>
          </header>

          {authFeedback ? (
            <p
              role={authFeedback.ok ? 'status' : 'alert'}
              className={['acct-feedback', authFeedback.ok ? 'is-ok' : 'is-error'].join(' ')}
            >
              {authFeedback.text}
            </p>
          ) : null}

          {/* ——— 1b. Activation fallback for a registered account ——— */}
          {!membershipChecking && !memberActive ? (
            <section className="acct-activate" aria-label="Activate your loyalty card" data-testid="loyalty-activate">
              <div>
                <p className="tws-eyebrow text-crimson">Loyalty card</p>
                <h3 className="acct-activate-title">Activate your loyalty card.</h3>
                <p className="acct-activate-copy">
                  Your account is registered but the card is not active yet. Activate it to start
                  receiving {LOYALTY_LADDER_SLASH} off your eligible orders.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleActivateCard()}
                disabled={activationPending}
                className="tws-pill h-11 shrink-0"
                data-testid="loyalty-activate-button"
              >
                {activationPending ? 'Activating…' : 'Activate my card'}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
              {activationNotice ? (
                <p
                  role={activationNotice.ok ? 'status' : 'alert'}
                  className={['acct-feedback', activationNotice.ok ? 'is-ok' : 'is-error'].join(' ')}
                >
                  {activationNotice.text}
                </p>
              ) : null}
            </section>
          ) : null}

          {/* ——— 2. Loyalty card — the page's centrepiece ——— */}
          <section className="acct-loyalty" aria-label="Loyalty card" data-testid="loyalty-card">
            <div className="acct-loyalty-head">
              <p className="lw-hero-eyebrow">
                <Award className="mr-1.5 inline h-3.5 w-3.5 align-[-2px]" strokeWidth={2.1} />
                Your rewards card
              </p>
              <h3 className="lw-hero-title">
                {nextRewardAvailable && nextPercent
                  ? `Next order: ${nextPercent}% off`
                  : hasLoyaltyCard
                    ? 'Your next reward is in progress'
                    : 'Your card is ready'}
              </h3>
            </div>

            <LoyaltyCard
              key={customer.id}
              memberName={displayName}
              email={customer.email}
              progress={progress}
              unlocked={nextRewardType as LoyaltyRewardType | null}
              unlockedPercent={nextPercent}
              pending={overviewLoading && !overview}
            />

            <p className="acct-note text-center" data-testid="loyalty-how-it-works">
              {loyaltyNote}
            </p>

            <div className="acct-loyalty-readout">
              <p className="acct-progress-line" data-testid="loyalty-progress-line">
                <strong>{progress}/5</strong>
                <span>delivered + paid orders on this card</span>
              </p>
              <p className="acct-next-line" data-testid="loyalty-remaining-copy">
                {overviewLoading && !overview ? 'Checking your next eligible order…' : remainingCopy}
              </p>
            </div>

            {!overview && !overviewLoading ? (
              <p className="acct-note text-center" role={overviewError ? 'alert' : 'status'} data-testid="loyalty-card-status">
                {overviewError
                  ? `${overviewError} `
                  : overviewEmpty
                    ? 'Your card is ready — delivered and paid orders will appear here.'
                    : 'Loyalty progress is temporarily unavailable.'}
                {overviewError ? (
                  <button type="button" onClick={() => void loadOverview()} className="text-action">Retry</button>
                ) : null}
              </p>
            ) : null}

            <ol className="acct-ladder" aria-label="Loyalty milestones">
              {LADDER.map((step) => {
                const done = step.order <= progress;
                const isNext = hasLoyaltyCard && step.order === progress + 1;
                return (
                  <li
                    key={step.order}
                    className={done ? 'is-done' : isNext && nextRewardAvailable ? 'is-unlocked' : isNext ? 'is-next' : ''}
                    data-testid={`loyalty-step-${step.order}`}
                    data-state={done ? 'complete' : isNext && nextRewardAvailable ? 'unlocked' : isNext ? 'next' : 'upcoming'}
                  >
                    <span className="acct-ladder-num">{done ? <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2.4} /> : step.order}</span>
                    <span className="acct-ladder-reward">{step.reward}</span>
                  </li>
                );
              })}
            </ol>
          </section>

          {/* ——— 3. My orders ——— */}
          <section className="acct-orders" aria-label="My orders">
            <div className="acct-section-head">
              <h3 className="tws-eyebrow text-ink-soft">My orders</h3>
              <span className="acct-count">
                {orders.length} {orders.length === 1 ? 'order' : 'orders'} · {completedCount}{' '}
                delivered + paid
              </span>
            </div>

            {overviewLoading && !overview ? (
              <p className="acct-note">Loading your orders…</p>
            ) : orders.length === 0 ? (
              <div className="acct-empty">
                <p>{noOrdersCopy}</p>
                <Link to="/shop" onClick={onNavigate} className="text-action">
                  Browse the collection
                </Link>
              </div>
            ) : (
              <ul className="ord-cards">
                {orders.map((order) => (
                  <AccountOrderCard
                    key={order.order_id}
                    order={order}
                    email={customer.email}
                    onNavigate={onNavigate}
                  />
                ))}
              </ul>
            )}
          </section>

          {/* ——— 4. Account details ——— */}
          <section className="acct-details" aria-label="Account details" data-testid="account-details-panel">
            <div className="acct-section-head">
              <h3 className="tws-eyebrow flex items-center gap-2 text-ink-soft">
                <UserRound className="h-4 w-4 text-crimson" strokeWidth={2} />
                Account details
              </h3>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="acct-signout"
              >
                <LogOut className="h-3.5 w-3.5" strokeWidth={1.8} />
                Sign out
              </button>
            </div>

            <dl className="acct-rows">
              <div>
                <dt>Name</dt>
                <dd>{displayName || 'Not provided yet'}</dd>
              </div>
              <div>
                <dt>Email</dt>
                <dd className="break-all">{customer.email}</dd>
              </div>
              <div>
                <dt>Phone</dt>
                <dd>{overview?.profile.phone || 'Not provided yet'}</dd>
              </div>
              <div>
                <dt>Delivery city</dt>
                <dd>
                  {[overview?.profile.city, overview?.profile.governorate]
                    .filter(Boolean)
                    .join(', ') || 'Not provided yet'}
                </dd>
              </div>
            </dl>

            <div className="acct-email-discount">
              <div>
                <p className="acct-email-title">Loyalty Card discount</p>
                <p className="acct-email-copy">
                  {!hasLoyaltyCard
                    ? 'Activate your loyalty card to start earning rewards.'
                    : nextRewardAvailable && nextPercent
                      ? `${nextPercent}% off your next eligible whole order. One card reward per order; rewards never stack.`
                      : 'Your next card reward is reserved for an order already in progress.'}
                </p>
              </div>
              <span className="acct-email-state">
                {!hasLoyaltyCard ? 'Not activated' : nextRewardAvailable ? 'Next reward ready' : 'In progress'}
              </span>
            </div>

            <div className="acct-email-discount">
              <div>
                <p className="acct-email-title">
                  <Percent className="inline h-3.5 w-3.5 align-[-2px] text-crimson" strokeWidth={2} />{' '}
                  10% Email Discount
                </p>
                <p className="acct-email-copy">
                  {discounts?.email_discount_eligible
                    ? 'Ready — applied automatically at checkout when no card reward applies.'
                    : discounts?.email_discount_used
                      ? 'Already used on a previous order.'
                      : 'Submit your email for a separate one-time discount. It never stacks with the Loyalty Card.'}
                </p>
              </div>
              {discounts?.email_discount_eligible || discounts?.email_discount_used ? (
                <span className="acct-email-state">
                  {discounts.email_discount_eligible ? 'Eligible' : 'Redeemed'}
                </span>
              ) : (
                <form onSubmit={handleEmailDiscountSubmit} className="acct-email-form">
                  <label htmlFor={`tws-discount-email-${mode}`} className="sr-only">
                    Email for Email Discount
                  </label>
                  <input
                    id={`tws-discount-email-${mode}`}
                    type="email"
                    required
                    value={customer.email}
                    readOnly
                    className="tws-field flex-1 min-w-[170px] text-[13.5px]"
                  />
                  <button type="submit" disabled={discountPending} className="tws-pill compact-pill">
                    {discountPending ? 'Applying…' : 'Unlock'}
                  </button>
                </form>
              )}
              {discountNotice ? (
                <p role={discountNotice.ok ? 'status' : 'alert'} className="acct-note">
                  {discountNotice.text}
                </p>
              ) : null}
            </div>
          </section>

          {/* ——— 5. Secondary: tracking + saved pieces (collapsed) ——— */}
          <details className="acct-more">
            <summary>
              Track an order
              <ChevronDown className="h-4 w-4" />
            </summary>
            <div className="acct-more-body">
              <p className="acct-note">
                Enter your order number and the email used at checkout to check live status.
              </p>
              <form onSubmit={runLookup} className="acct-form acct-form--inline">
                <label className="acct-field">
                  <span>Order number (Reference)</span>
                  <input
                    type="text"
                    value={reference}
                    onChange={(event) => setReference(event.target.value.toUpperCase())}
                    placeholder="TWS-2026-000000"
                    className="tws-field tracking-[0.08em]"
                  />
                </label>
                <label className="acct-field">
                  <span>Email on the order</span>
                  <input
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@example.com"
                    autoComplete="email"
                    className="tws-field"
                  />
                </label>
                <button type="submit" disabled={lookup.status === 'loading'} className="tws-pill h-11">
                  {lookup.status === 'loading' ? 'Checking…' : 'Find my order'}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </form>

              {lookup.status === 'missing' ? (
                <p role="status" className="acct-feedback is-error">
                  {lookup.message}
                </p>
              ) : null}
              {lookup.status === 'found' ? (
                <OrderTrackingResult
                  order={lookup.order}
                  lookupEmail={lookup.email}
                  onNavigate={onNavigate}
                />
              ) : null}
            </div>
          </details>

          <details className="acct-more">
            <summary>
              Saved pieces · {String(saved.length).padStart(2, '0')}
              <ChevronDown className="h-4 w-4" />
            </summary>
            <div className="acct-more-body">
              {saved.length === 0 ? (
                <p className="acct-note">
                  Tap the heart on any piece to keep it here for your next order.
                </p>
              ) : (
                <ul className="acct-saved">
                  {saved.map((product) => (
                    <li key={product.id}>
                      <span className="acct-saved-photo">
                        {product.images?.[0]?.url ? (
                          <img
                            src={product.images[0].url}
                            alt={product.images[0].alt_text ?? product.name}
                            loading="lazy"
                          />
                        ) : null}
                      </span>
                      <span className="min-w-0 flex-1">
                        <Link
                          to={`/product/${product.slug}`}
                          onClick={onNavigate}
                          className="block truncate text-[14px] font-semibold text-ink hover:text-crimson"
                        >
                          {product.name}
                        </Link>
                        <span className="mt-0.5 block text-[12.5px] text-ink-faint">
                          {formatEGP(product.price)}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleWishlist(product.id)}
                        aria-label={`Remove ${product.name} from saved pieces`}
                        className="acct-saved-remove"
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={1.7} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </details>

          <details className="acct-more">
            <summary>
              <Heart className="h-3.5 w-3.5 text-crimson" strokeWidth={2} />
              Your bag
              <ChevronDown className="h-4 w-4" />
            </summary>
            <div className="acct-more-body">
              <p className="acct-note">
                {itemCount === 0
                  ? 'Your bag is empty.'
                  : `${itemCount} ${itemCount === 1 ? 'piece' : 'pieces'} · ${formatEGP(subtotal)}`}
              </p>
              {mode === 'panel' ? (
                <button
                  type="button"
                  onClick={() => {
                    onNavigate?.();
                    openDrawer();
                  }}
                  className="text-action"
                >
                  Open bag
                </button>
              ) : (
                <Link to="/cart" className="text-action">
                  Open bag
                </Link>
              )}
            </div>
          </details>

          <p className="acct-foot">
            <PackageSearch className="inline h-3.5 w-3.5 align-[-2px] text-crimson" strokeWidth={1.8} />{' '}
            Cash on delivery across Egypt. Guest checkout is always available.
          </p>
        </>
      )}
    </div>
  );
}
