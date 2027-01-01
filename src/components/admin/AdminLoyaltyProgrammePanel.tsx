import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Clock } from 'lucide-react';
import { rpc } from '../../lib/rpc';
import type { LoyaltyProgram } from '../../types/database';

/** PostgREST says "Could not find the function … in the schema cache" when the
 * function is absent OR the cache is stale. Only the first is worth explaining
 * to staff, and it means a migration has not been applied. */
function isMissingFunction(message: string): boolean {
  return /could not find the function|does not exist|schema cache/i.test(message);
}

function formatWhen(value: string | null) {
  if (!value) return 'not recorded';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
}

/**
 * Read-only view of the approved Loyalty Card cycle.
 *
 * The old console allowed staff to change milestones 3 and 4 and promised a free
 * pair at milestone 5. Migration 015 deliberately makes the new ladder fixed:
 * 10 / 5 / 10 / 20 / 50 percent off the whole eligible order. Keeping editable
 * controls here would imply settings that the server does not honour.
 */
export function AdminLoyaltyProgrammePanel(_props: { onSaved?: () => void }) {
  const [programme, setProgramme] = useState<LoyaltyProgram | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState('loading');
    setError(null);
    try {
      const preview = await rpc<LoyaltyProgram>('loyalty_program_preview');
      setProgramme(preview);
      setState('idle');
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not read the loyalty programme.');
      setState('error');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="cms" data-testid="loyalty-programme">
      <div className="cms-head">
        <div>
          <h2 className="text-sm font-medium tracking-[0.2em] text-ink uppercase">
            Loyalty card programme
          </h2>
          <p className="mt-1 max-w-[64ch] text-xs leading-relaxed text-ink-faint">
            The fixed cycle is 10% / 15% / 20% / 25% / 30% off the whole eligible order. A position
            counts only after the order is delivered and its COD payment is confirmed; the cycle then
            repeats. New orders receive percentage discounts only.
          </p>
        </div>
        <span className={state === 'error' ? 'cms-chip is-dirty' : 'cms-chip'}>
          <Clock className="h-3 w-3" />
          {state === 'error'
            ? 'Programme unavailable'
            : programme
              ? `In force from ${formatWhen(programme.effective_from)}`
              : 'Reading…'}
        </span>
      </div>

      {error ? (
        <div role="alert" className="cms-banner is-error">
          {isMissingFunction(error) ? (
            <>
              <p className="font-semibold">The Loyalty Card cycle is not installed in this database yet.</p>
              <p className="mt-1 leading-relaxed">
                Apply <code className="mx-1">015_loyalty_card_cycle.sql</code> in the Supabase SQL editor,
                then reload this page. Existing orders and their original totals are preserved.
              </p>
            </>
          ) : (
            <p className="leading-relaxed">{error}</p>
          )}
          <p className="mt-1 text-[10.5px] text-ink-faint">{error}</p>
          <button type="button" className="mt-2 cms-btn" onClick={() => void load()}>
            Try again
          </button>
        </div>
      ) : null}

      {state === 'loading' && !programme ? (
        <p className="text-xs text-ink-faint">Reading the current programme…</p>
      ) : programme ? (
        <ol className="grid gap-2 sm:grid-cols-5" aria-label="Fixed ladder of rewards">
          {programme.milestones.map((milestone) => (
            <li
              key={milestone.slot}
              className={`border px-3 py-3 ${milestone.slot === 5 ? 'border-crimson/45 bg-crimson/[0.04]' : 'border-ink/12'}`}
            >
              <p className="text-[10px] tracking-[0.16em] text-ink-faint uppercase">
                Order {milestone.slot} of 5
              </p>
              <p className="mt-1 text-[12.5px] font-medium text-ink">{milestone.label}</p>
              <p className="mt-0.5 text-[11px] text-ink-faint">{milestone.percent}% off</p>
            </li>
          ))}
        </ol>
      ) : null}

      <div className="cms-banner">
        <p className="font-semibold">Fixed ladder — read only</p>
        <p className="mt-1 leading-relaxed">
          The programme has no editable reward settings. Existing orders and receipts retain their
          original totals; new cycle progress comes only from delivered and payment-confirmed orders.
        </p>
      </div>

      <p className="flex items-start gap-1.5 text-[10.5px] leading-relaxed text-ink-faint">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        EMAIL10 remains a separate newsletter benefit. Popup activation creates a Loyalty Card only; it
        does not create a newsletter subscription. Loyalty and email rewards never stack, and the loyalty
        reward takes precedence when both are eligible.
      </p>
    </section>
  );
}
