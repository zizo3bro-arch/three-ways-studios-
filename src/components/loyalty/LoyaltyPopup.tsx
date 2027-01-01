import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowRight, X } from 'lucide-react';
import { useCustomerAuth } from '../../context/CustomerAuthContext';
import { useLoyaltyPromo } from '../../context/LoyaltyPromoContext';

/** The invitation is the storefront's opening beat, so it stays on the home
 *  page only (the existing behaviour). Product, bag, checkout and account
 *  screens are never covered by it; the announcement bar is what travels with
 *  the shopper. */
const INVITATION_ROUTE = '/';

const CLOSE_DRAG = 64;
const EXPAND_DRAG = -44;
const ENTRANCE_DELAY = 1400;

/**
 * The approved bottom Loyalty Card invitation.
 *
 * It slides up from the bottom edge on an ivory sheet, shows the two supplied
 * card faces together, and sends the shopper to the existing Customer Account
 * page — the only place an account, and therefore a card, is created. The old
 * in-popup email form, the order-by-order discount table and the restart
 * notice are gone; the sheet explains the programme in one line.
 *
 * Whether it may appear at all is decided by the persistent membership status,
 * never by a click: an account with an active card never sees it.
 */
export function LoyaltyPopup() {
  const location = useLocation();
  const { loading: authLoading, available } = useCustomerAuth();
  const { memberActive, checking, popupDismissed, dismissPopup, markPopupSeen } = useLoyaltyPromo();
  const [visible, setVisible] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [dragging, setDragging] = useState(0);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const openedRef = useRef(false);
  const startRef = useRef<{ y: number; active: boolean }>({ y: 0, active: false });
  const dragRef = useRef(0);
  const hiddenHere = location.pathname !== INVITATION_ROUTE;

  useEffect(() => {
    setExpanded(false);
    setDragging(0);
  }, [location.pathname]);

  useEffect(() => {
    // Reasons to stay away entirely: the destination page, an activated card,
    // an earlier skip, or an offline studio. None of these is a click state.
    if (hiddenHere || memberActive || popupDismissed || !available) {
      setVisible(false);
      return;
    }
    // Never interrupt while the account's card is still being read.
    if (authLoading || checking) return;
    // One invitation per browser session; navigation never re-opens it.
    if (openedRef.current) return;
    const timer = window.setTimeout(() => {
      openedRef.current = true;
      setVisible(true);
      markPopupSeen();
    }, ENTRANCE_DELAY);
    return () => window.clearTimeout(timer);
  }, [authLoading, checking, memberActive, popupDismissed, available, hiddenHere, markPopupSeen]);

  const close = useCallback(() => {
    setVisible(false);
    dismissPopup();
  }, [dismissPopup]);

  useEffect(() => {
    if (!visible) return;
    // Never steal focus from a shopper who is already typing somewhere.
    const active = document.activeElement;
    if (!active || active === document.body) closeRef.current?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [visible, close]);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    startRef.current = { y: event.clientY, active: true };
    dragRef.current = 0;
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!startRef.current.active) return;
    const delta = event.clientY - startRef.current.y;
    dragRef.current = delta;
    setDragging(delta > 0 ? Math.min(delta, 220) : 0);
  };

  const onPointerUp = () => {
    if (!startRef.current.active) return;
    startRef.current.active = false;
    const delta = dragRef.current;
    dragRef.current = 0;
    setDragging(0);
    // Swipe down closes, swipe up expands, a tap on the handle toggles.
    if (delta >= CLOSE_DRAG) close();
    else if (delta <= EXPAND_DRAG) setExpanded(true);
    else if (delta > 0) setExpanded(false);
  };

  const onGrabTap = () => {
    setExpanded((current) => !current);
  };

  if (!visible) return null;

  const sheetStyle = dragging
    ? ({ transform: `translate3d(0, ${dragging}px, 0)`, transition: 'none' } as const)
    : undefined;

  return (
    <section
      className={['loyalty-sheet', expanded ? 'is-expanded' : '', dragging ? 'is-dragging' : '']
        .filter(Boolean)
        .join(' ')}
      style={sheetStyle}
      role="dialog"
      aria-modal="false"
      aria-labelledby="loyalty-sheet-title"
      aria-describedby="loyalty-sheet-sub"
      data-testid="loyalty-popup"
      data-expanded={expanded ? 'true' : 'false'}
    >
      <div
        className="loyalty-sheet-grab"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <button
          type="button"
          className="loyalty-sheet-handle"
          aria-label={expanded ? 'Collapse the loyalty invitation' : 'Expand the loyalty invitation'}
          aria-expanded={expanded}
          onClick={onGrabTap}
          data-testid="loyalty-popup-handle"
        />
      </div>

      <button
        ref={closeRef}
        type="button"
        className="loyalty-sheet-close"
        aria-label="Close loyalty program popup"
        onClick={close}
      >
        <X aria-hidden="true" strokeWidth={1.9} />
      </button>

      <div className="loyalty-sheet-art" data-testid="loyalty-popup-cards">
        <img
          className="loyalty-sheet-card loyalty-sheet-card--wordmark"
          src="/images/loyalty-card-front.png"
          alt="Back of the Three Ways Studios loyalty card: five circles above THREEWAYS"
          width={1343}
          height={781}
          draggable={false}
          decoding="async"
        />
        <img
          className="loyalty-sheet-card loyalty-sheet-card--artwork"
          src="/images/loyalty-card-back.png"
          alt="Front of the Three Ways Studios loyalty card: running animal artwork with the studio signature"
          width={1344}
          height={788}
          draggable={false}
          decoding="async"
        />
      </div>

      <h2 id="loyalty-sheet-title" className="loyalty-sheet-title">
        UNLOCK YOUR <span>REWARDS</span>
      </h2>
      <p id="loyalty-sheet-sub" className="loyalty-sheet-sub">
        Join our Loyalty Program and get huge discounts with every order.
      </p>

      {expanded ? (
        <p className="loyalty-sheet-more" data-testid="loyalty-popup-expanded">
          Sign in or create your account and your card is activated there. Every delivered order with
          confirmed payment moves your card forward, and the discount is applied to the whole order.
        </p>
      ) : null}

      <Link
        to="/account"
        className="loyalty-sheet-cta"
        data-testid="loyalty-popup-cta"
        onClick={() => {
          // Navigating is not activation: the sheet simply steps aside until the
          // account page reports a real card.
          setVisible(false);
        }}
      >
        <span>ACTIVATE YOUR LOYALTY CARD</span>
        <ArrowRight aria-hidden="true" strokeWidth={2} />
      </Link>
    </section>
  );
}
