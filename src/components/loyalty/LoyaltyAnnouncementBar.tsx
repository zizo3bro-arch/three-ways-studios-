import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Gift } from 'lucide-react';
import { useCustomerAuth } from '../../context/CustomerAuthContext';
import { useLoyaltyPromo } from '../../context/LoyaltyPromoContext';

/**
 * Burgundy announcement strip above the masthead.
 *
 * It disappears for one reason only: the signed-in account has a real,
 * server-confirmed Loyalty Card. Guests, skipped popups and local clicks keep
 * it visible. The whole strip is the link to the existing Customer Account
 * page — there is no separate loyalty route.
 */
export function LoyaltyAnnouncementBar() {
  const { loading: authLoading } = useCustomerAuth();
  const { memberActive, checking } = useLoyaltyPromo();

  // While the account's card is still being read, stay hidden so an activated
  // member never sees the promotion flash. Guests resolve almost instantly.
  const visible = !authLoading && !checking && !memberActive;

  // The masthead is fixed, so the page's own header offset has to grow with the
  // strip. One custom property keeps every existing `--header` calculation
  // correct without touching the layouts.
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('tws-has-announcement', visible);
    return () => root.classList.remove('tws-has-announcement');
  }, [visible]);

  if (!visible) return null;

  return (
    <div className="loyalty-bar" data-testid="loyalty-announcement-bar">
      <Link to="/account" className="loyalty-bar-link">
        <Gift className="loyalty-bar-icon" strokeWidth={1.6} aria-hidden="true" />
        <span className="loyalty-bar-text">10% OFF when you activate your card.</span>
      </Link>
    </div>
  );
}
