import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { useCustomerAuth } from '../../context/CustomerAuthContext';
import { activateLoyaltyMembership } from '../../lib/api';
import type { LoyaltyActivationResult } from '../../types/database';

const DISMISS_KEY = 'tws_loyalty_popup_dismissed_v1';
const SEEN_KEY = 'tws_loyalty_popup_seen_v1';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function storageGet(kind: 'local' | 'session', key: string): boolean {
  try {
    return Boolean((kind === 'local' ? window.localStorage : window.sessionStorage).getItem(key));
  } catch {
    return false;
  }
}

function storageSet(kind: 'local' | 'session', key: string): void {
  try {
    (kind === 'local' ? window.localStorage : window.sessionStorage).setItem(key, '1');
  } catch {
    // Storage can be disabled; the in-memory dismissed state still works.
  }
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M5 5 19 19M19 5 5 19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

/**
 * The approved Loyalty Card popup. The first screen is deliberately the same
 * artwork-led invitation as the supplied design; SIGN UP NOW reveals only the
 * email activation step. No newsletter or second promotion is created here.
 */
export function LoyaltyPopup() {
  const location = useLocation();
  const isHome = location.pathname === '/';
  const { customer, loading: authLoading, available } = useCustomerAuth();
  const [visible, setVisible] = useState(false);
  const [step, setStep] = useState<'intro' | 'form' | 'success'>('intro');
  const [email, setEmail] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LoyaltyActivationResult | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const emailRef = useRef<HTMLInputElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setDismissed(storageGet('local', DISMISS_KEY) || storageGet('session', SEEN_KEY));
  }, []);

  useEffect(() => {
    if (authLoading || !available || dismissed || customer || !isHome) {
      setVisible(false);
      return;
    }
    if (storageGet('local', DISMISS_KEY) || storageGet('session', SEEN_KEY)) {
      setDismissed(true);
      setVisible(false);
      return;
    }

    let timer: number | undefined;
    const cancelInvitation = () => {
      if (timer !== undefined) window.clearTimeout(timer);
    };
    // Do not interrupt a shopper who is already using the store. The invitation
    // is deliberately delayed and home-page-only, never a checkout/product modal.
    window.addEventListener('pointerdown', cancelInvitation, { once: true });
    window.addEventListener('keydown', cancelInvitation, { once: true });
    timer = window.setTimeout(() => {
      setStep('intro');
      setVisible(true);
      storageSet('session', SEEN_KEY);
    }, 1200);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener('pointerdown', cancelInvitation);
      window.removeEventListener('keydown', cancelInvitation);
    };
  }, [authLoading, available, customer, dismissed, isHome]);

  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [visible]);

  useEffect(() => {
    if (visible && step === 'form') emailRef.current?.focus();
    if (visible && step === 'intro') closeRef.current?.focus();
  }, [visible, step]);

  function close() {
    setVisible(false);
    setDismissed(true);
    storageSet('local', DISMISS_KEY);
    storageSet('session', SEEN_KEY);
  }

  function onBackdropClick(event: MouseEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget) close();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const cleanEmail = email.trim().toLowerCase();
    setError(null);
    if (!EMAIL_PATTERN.test(cleanEmail)) {
      setError('Enter a valid email address.');
      return;
    }
    setPending(true);
    const response = await activateLoyaltyMembership(cleanEmail);
    setPending(false);
    if (!response.ok || !response.result) {
      setError(response.message || 'Your card could not be activated. Please try again.');
      return;
    }
    setResult(response.result);
    setStep('success');
    // A confirmed activation is a persistent dismissal too; it must not pop up
    // again on the next internal navigation or visit.
    storageSet('local', DISMISS_KEY);
    storageSet('session', SEEN_KEY);
  }

  if (!visible) return null;

  const alreadyActive = result?.already_active === true;
  const firstOrderUnlocked = result?.first_order_reward_unlocked === true;
  const nextPercent = result?.next_position_percent;

  return (
    <div className="loyalty-popup-backdrop" onMouseDown={onBackdropClick} data-testid="loyalty-popup-backdrop">
      <section
        className="loyalty-popup"
        role="dialog"
        aria-modal="true"
        aria-labelledby="loyalty-popup-title"
        data-testid="loyalty-popup"
      >
        <button
          ref={closeRef}
          type="button"
          className="loyalty-popup-close"
          aria-label="Close loyalty program popup"
          onClick={close}
        >
          <CloseIcon />
        </button>

        <div className="loyalty-popup-cards" aria-hidden="true">
          <img
            className="loyalty-popup-card loyalty-popup-card--script"
            src="/images/loyalty-card-back.png"
            alt=""
            width={1344}
            height={788}
            draggable={false}
          />
          <img
            className="loyalty-popup-card loyalty-popup-card--rings"
            src="/images/loyalty-card-front.png"
            alt=""
            width={1343}
            height={781}
            draggable={false}
          />
        </div>

        <div className="loyalty-popup-content">
          <h2 id="loyalty-popup-title">Join Our<br />Loyalty Program</h2>
          <p className="loyalty-popup-offer">
            <span aria-hidden="true" />
            <span>Get <strong>10% OFF</strong> on your first order!</span>
            <span aria-hidden="true" />
          </p>

          {step === 'intro' ? (
            <button type="button" className="loyalty-popup-signup" onClick={() => setStep('form')}>
              SIGN UP NOW
            </button>
          ) : null}

          {step === 'form' ? (
            <form className="loyalty-popup-form" onSubmit={submit} noValidate>
              <label htmlFor="loyalty-popup-email">Email address</label>
              <input
                ref={emailRef}
                id="loyalty-popup-email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setError(null);
                }}
                placeholder="you@example.com"
                aria-describedby={error ? 'loyalty-popup-error' : undefined}
              />
              {error ? (
                <p id="loyalty-popup-error" className="loyalty-popup-message is-error" role="alert">
                  {error}
                </p>
              ) : null}
              <button type="submit" className="loyalty-popup-signup" disabled={pending}>
                {pending ? 'ACTIVATING…' : 'ACTIVATE MY CARD'}
              </button>
            </form>
          ) : null}

          {step === 'success' && result ? (
            <div className="loyalty-popup-success" role="status">
              <p>
                {alreadyActive
                  ? 'This email already has an active Loyalty Card. No duplicate membership or reward was added.'
                  : firstOrderUnlocked
                    ? 'Your Loyalty Card is active. 10% off your first order is unlocked.'
                    : `Your Loyalty Card is active. Your next reward is ${nextPercent ?? 0}% off your next eligible order.`}
              </p>
              <button type="button" className="loyalty-popup-signup" onClick={close}>
                CONTINUE SHOPPING
              </button>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
