import { useEffect, useRef, useState } from 'react';
import { LOYALTY_LADDER_STEPS } from '../../lib/loyalty';

export type LoyaltyRewardKind =
  | 'percent_10'
  | 'percent_15'
  | 'percent_20'
  | 'percent_25'
  | 'percent_30';

export interface LoyaltyCardProps {
  memberName: string;
  email: string;
  /** Completed, delivered-plus-paid orders inside the current cycle (0–4). */
  progress: number;
  /** The server-derived reward attached to the next eligible order. */
  unlocked?: LoyaltyRewardKind | null;
  unlockedPercent?: number | null;
  pending?: boolean;
  autoReveal?: boolean;
}

// Geometry measured from the supplied 1343x781 front artwork. The original
// printed rings remain the artwork; these overlays only show completion/hints.
const CIRCLES = [
  { cx: 0.14483, cy: 0.21446, w: 0.13403, h: 0.23303 },
  { cx: 0.32762, cy: 0.21383, w: 0.13321, h: 0.23175 },
  { cx: 0.5134, cy: 0.21446, w: 0.1385, h: 0.24072 },
  { cx: 0.69658, cy: 0.21446, w: 0.13403, h: 0.23303 },
  { cx: 0.88347, cy: 0.21511, w: 0.1385, h: 0.23944 },
];

// Mirrors the server ladder; the database still owns every percentage.
const MILESTONES = LOYALTY_LADDER_STEPS.map((step) => ({ label: step.label, reward: step.reward }));

function Check({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path d="M4.5 12.6 9.4 17.4 19.5 6.9" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The physical card, with a one-shot flip and a server-driven next reward. */
export function LoyaltyCard({
  memberName,
  email,
  progress,
  unlocked = null,
  unlockedPercent = null,
  pending = false,
  autoReveal = true,
}: LoyaltyCardProps) {
  const [showFront, setShowFront] = useState(false);
  const [announce, setAnnounce] = useState('');
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const played = useRef(false);

  const safeProgress = Math.max(0, Math.min(4, Math.round(progress)));
  const cardLabel = `${memberName || 'Three Ways Studios member'} loyalty card for ${email}`;
  const nextPercent = unlockedPercent;

  useEffect(() => {
    if (!autoReveal || played.current) return;
    const node = wrapRef.current;
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !node || typeof IntersectionObserver === 'undefined') {
      setShowFront(true);
      played.current = true;
      return;
    }
    let timer: number | undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        timer = window.setTimeout(() => {
          played.current = true;
          setShowFront(true);
        }, 900);
      },
      { threshold: 0.5 }
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
      if (timer) window.clearTimeout(timer);
    };
  }, [autoReveal]);

  const flip = () => {
    played.current = true;
    setShowFront((current) => {
      setAnnounce(current ? 'Showing the back of your card' : 'Showing the front of your card');
      return !current;
    });
  };

  return (
    <div className="lw-card" ref={wrapRef} data-testid="loyalty-card-art">
      <input
        type="checkbox"
        id="loyalty-card-flip"
        className="lw-card-input"
        checked={showFront}
        onChange={flip}
        data-testid="loyalty-card-input"
        aria-label="Turn the loyalty card over"
      />
      <div className="lw-card-stage">
        <label htmlFor="loyalty-card-flip" className="lw-card-tilt" data-testid="loyalty-card-label">
          <span className={`lw-card-3d${showFront ? ' is-front' : ''}`} data-testid="loyalty-card-3d" data-side={showFront ? 'front' : 'back'}>
            <span className="lw-card-face lw-card-face--back">
              <img src="/images/loyalty-card-back.png" alt={`${cardLabel} — back`} width={1344} height={788} draggable={false} decoding="async" fetchPriority="high" />
            </span>
            <span className="lw-card-face lw-card-face--front">
              <img src="/images/loyalty-card-front.png" alt={`${cardLabel} — front, ${safeProgress} of 5 orders completed`} width={1343} height={781} draggable={false} decoding="async" />
              <span className="lw-stamps" aria-hidden="true">
                {CIRCLES.map((circle, index) => {
                  const done = index < safeProgress;
                  const isNext = index === safeProgress;
                  const hint = !done && isNext && !pending && nextPercent ? `${nextPercent}%` : null;
                  return (
                    <span
                      key={circle.cx}
                      className={['lw-stamp', done ? 'is-done' : '', isNext && !done ? 'is-ready' : '', pending ? 'is-pending' : ''].filter(Boolean).join(' ')}
                      style={{ left: `${circle.cx * 100}%`, top: `${circle.cy * 100}%`, width: `${circle.w * 100}%`, height: `${circle.h * 100}%` }}
                      data-testid={`loyalty-circle-${index + 1}`}
                      data-complete={done ? 'true' : 'false'}
                    >
                      <span className="lw-stamp-inner">
                        {done ? <Check className="lw-stamp-check" /> : hint ? <span className="lw-stamp-hint">{hint}</span> : null}
                      </span>
                    </span>
                  );
                })}
              </span>
            </span>
          </span>
        </label>
      </div>

      <p className="lw-card-hint" aria-live="polite">
        {showFront ? 'Tap the card to see the back' : 'Tap the card to see the front'}
        <span className="lw-sr-only">{announce}</span>
      </p>

      <div className="lw-progress">
        <div className="lw-progress-row">
          <p className="lw-progress-count" data-testid="loyalty-progress-text">
            {pending ? 'Checking your orders…' : <><strong>{safeProgress}</strong><span className="lw-progress-of">/ 5</span><span className="lw-progress-label">orders counted</span></>}
          </p>
          <ol className="lw-dots" aria-label="Loyalty milestones">
            {MILESTONES.map((milestone, index) => {
              const done = index < safeProgress;
              const next = index === safeProgress;
              return <li key={milestone.label} className={done ? 'is-done' : next ? 'is-next' : ''} title={`${milestone.label} · ${milestone.reward}`} data-testid={`loyalty-milestone-${index + 1}`} data-state={done ? 'complete' : next ? 'next' : 'upcoming'} />;
            })}
          </ol>
        </div>
        <p className="lw-next-reward" data-testid="loyalty-next-reward">
          {pending ? 'Checking your next eligible order…' : nextPercent && unlocked ? (
            <>Next eligible order: <strong>{nextPercent}% off</strong> <span>· {MILESTONES[safeProgress].label}</span></>
          ) : (
            'Next reward unavailable'
          )}
        </p>
      </div>
    </div>
  );
}
