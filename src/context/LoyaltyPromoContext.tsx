import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useCustomerAuth } from './CustomerAuthContext';
import { fetchLoyaltyMembershipStatus } from '../lib/api';
import type { LoyaltyMembershipStatus } from '../types/database';

/** Remembers only that this browser closed the invitation sheet. It never
 *  stands in for a real membership. */
const POPUP_DISMISSED_KEY = 'tws_loyalty_popup_dismissed_v2';
const POPUP_SEEN_KEY = 'tws_loyalty_popup_seen_v2';

function readFlag(kind: 'local' | 'session', key: string): boolean {
  try {
    const store = kind === 'local' ? window.localStorage : window.sessionStorage;
    return Boolean(store.getItem(key));
  } catch {
    return false;
  }
}

function writeFlag(kind: 'local' | 'session', key: string): void {
  try {
    const store = kind === 'local' ? window.localStorage : window.sessionStorage;
    store.setItem(key, '1');
  } catch {
    // Storage can be disabled; in-memory state still drives this session.
  }
}

interface LoyaltyPromoValue {
  /**
   * The single source of truth for hiding the activation promotion: a real
   * `loyalty_memberships` row for the signed-in account, read from PostgreSQL.
   * A guest (or an account without a card) is always `false`.
   */
  memberActive: boolean;
  /** The full server answer, so the account page can show real progress. */
  status: LoyaltyMembershipStatus | null;
  /** True while the account's membership is being read. */
  checking: boolean;
  /** Guest or a signed-in account that may still activate a card. */
  canActivate: boolean;
  /** The sheet was closed or skipped in this browser. */
  popupDismissed: boolean;
  dismissPopup: () => void;
  /** Set `seen` when the sheet opens so it is not re-opened by every route change. */
  markPopupSeen: () => void;
  /** Re-read the persistent membership after registration or activation. */
  refresh: () => Promise<void>;
  /** Confirmed activation from a server response: hide the promotion now and re-read. */
  markActivated: () => void;
}

const LoyaltyPromoContext = createContext<LoyaltyPromoValue | null>(null);

export function LoyaltyPromoProvider({ children }: { children: ReactNode }) {
  const { customer, loading: authLoading, available } = useCustomerAuth();
  const [status, setStatus] = useState<LoyaltyMembershipStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [activated, setActivated] = useState(false);
  const [popupDismissed, setPopupDismissed] = useState(false);
  const request = useRef(0);

  useEffect(() => {
    setPopupDismissed(readFlag('local', POPUP_DISMISSED_KEY) || readFlag('session', POPUP_SEEN_KEY));
  }, []);

  const refresh = useCallback(async () => {
    if (!customer || !available) {
      setStatus(null);
      setChecking(false);
      return;
    }
    const id = ++request.current;
    setChecking(true);
    const result = await fetchLoyaltyMembershipStatus(customer.email);
    if (id !== request.current) return;
    setChecking(false);
    setStatus(result.status);
  }, [customer, available]);

  useEffect(() => {
    if (authLoading) return;
    if (!customer || !available) {
      request.current += 1;
      setStatus(null);
      setChecking(false);
      setActivated(false);
      return;
    }
    void refresh();
  }, [authLoading, customer, available, refresh]);

  // Signing out must never leave a member-only state behind.
  useEffect(() => {
    if (!customer) setActivated(false);
  }, [customer]);

  const dismissPopup = useCallback(() => {
    setPopupDismissed(true);
    writeFlag('local', POPUP_DISMISSED_KEY);
    writeFlag('session', POPUP_SEEN_KEY);
  }, []);

  const markPopupSeen = useCallback(() => {
    writeFlag('session', POPUP_SEEN_KEY);
  }, []);

  const markActivated = useCallback(() => {
    setActivated(true);
    setStatus((current) => (current ? { ...current, active: true } : current));
    void refresh();
  }, [refresh]);

  const memberActive = activated || status?.active === true;

  const value = useMemo<LoyaltyPromoValue>(
    () => ({
      memberActive,
      status,
      checking,
      canActivate: Boolean(customer) && !memberActive,
      popupDismissed,
      dismissPopup,
      markPopupSeen,
      refresh,
      markActivated,
    }),
    [memberActive, status, checking, customer, popupDismissed, dismissPopup, markPopupSeen, refresh, markActivated]
  );

  return <LoyaltyPromoContext.Provider value={value}>{children}</LoyaltyPromoContext.Provider>;
}

export function useLoyaltyPromo(): LoyaltyPromoValue {
  const value = useContext(LoyaltyPromoContext);
  if (!value) throw new Error('useLoyaltyPromo must be used inside LoyaltyPromoProvider');
  return value;
}
