# Loyalty Card — approved ladder, announcement bar and bottom invitation

## 1. The ladder

| Position | Whole-order discount |
| --- | --- |
| 1 | 10% |
| 2 | 15% |
| 3 | 20% |
| 4 | 25% |
| 5 | 30% |
| 6 (wraps to 1) | 10% |

The sequence restarts at 10% automatically after the fifth completed position.

**One source of truth in the database.** `public.loyalty_position_percent()`,
`public.loyalty_position_type()` and `public.loyalty_position_label()` are the only place the
percentages are defined (`supabase/migrations/016_loyalty_discount_ladder.sql`). Everything that
prints, prices or stores a loyalty discount resolves them at run time:

- `quote_cod_order()` → the customer-facing quotation,
- `create_cod_order()` / `create_cod_order_core()` → the saved receipt and `loyalty_cycle_rewards` row,
- `get_customer_account_overview()`, `get_loyalty_membership_status()`,
  `activate_loyalty_membership()`, `loyalty_program_preview()`, `admin_customer_profile()` → every display.

**One source of truth in the storefront.** `src/lib/loyalty.ts` mirrors the same five percentages for
static copy only (the signed-out account ladder, the card captions, the checkout invitation, the
console labels). `tests/frontend.test.mjs` fails if any surface prints a retired percentage
(`5% / 10% / 20% / 50%`, `percent_5`, `percent_50`).

## 2. What a successful order means (unchanged)

A position counts only when **its own order is `delivered` and its COD payment is confirmed**
(`confirmed` / `collected` / `paid`). Precisely, `loyalty_membership_completed_count()` counts
`loyalty_cycle_rewards` rows with `status = 'redeemed'` whose order satisfies both conditions.

- `pending`, `confirmed`, `processing`, `ready`, `shipped` orders do not advance the card.
- `cancelled` / `refused` orders, full refunds and reversed payments release the position again.
- Repeated delivery or payment updates are idempotent: one order can never count twice.
- A reserved position blocks a second checkout until it settles, and a released position can never be
  claimed beneath a later active reward (unique indexes `uq_loyalty_cycle_active_seq` and
  `uq_loyalty_cycle_active_order`).
- Discounts are computed, clamped and stored by PostgreSQL. The browser sends no percentage, total or
  reward, and the checkout keeps its existing idempotent request-ID behaviour.

## 3. The two promotion surfaces

| Surface | Where | Behaviour |
| --- | --- | --- |
| Announcement bar | Every storefront page, above the existing masthead | Burgundy strip (`#8a0417`), white gift glyph, exactly `10% OFF when you activate your card.`, no separator and no close control. The whole strip links to `/account`. It stays after the sheet is skipped, closed, swiped away or forgotten. |
| Bottom invitation sheet | Home page only (the pre-existing invitation surface) | Ivory sheet anchored to the bottom edge, rounded top corners, slide-up entrance, both supplied card faces overlapped at slight angles, `UNLOCK YOUR REWARDS`, `Join our Loyalty Program and get huge discounts with every order.`, `ACTIVATE YOUR LOYALTY CARD →` linking to `/account`. Dismissible by close button, Escape or a downward swipe; expandable by tapping or swiping up the handle. |

Retired from the sheet: the in-popup email activation form, the order-by-order discount table and the
“after order 5 / new card” restart message. There is no separate loyalty page.

**Hidden only by a real card.** `/src/context/LoyaltyPromoContext.tsx` asks PostgreSQL
(`get_loyalty_membership_status`) for the signed-in account and hides both surfaces only when that row
exists (`active === true`). Registration creates the card through the existing `auth.users` trigger, so
"registered **and** activated" is the same persisted state. Guests — and a shopper who merely closed the
sheet — keep seeing the announcement bar. Nothing is hidden on the strength of a click or a
`localStorage` flag.

The masthead is fixed, so the strip publishes `--announce-height` once it is on screen and
`--header: calc(var(--nav-height) + var(--announce-height))` shifts every existing page offset, the
anchor scroll position and the sticky account navigation together. No page layout was redesigned.

## 4. Verification

```sh
npm test        # 98 SQL/SSR/contract tests, including the ladder and the promo markup
npm run typecheck
npm run build
npm run test:e2e   # requires a browser: tests/loyalty-popup.spec.mjs, storefront.spec.mjs, visual.spec.mjs
```

`tests/loyalty-cycle.test.mjs` proves the ladder end to end in real PostgreSQL: 10 → 15 → 20 → 25 → 30
→ 10 → 15 across delivered-plus-paid orders, wrap-around at five, refusal of the retired percentages,
re-runnability of `016` without re-pricing saved rewards, and the guard that `016` cannot run before
`015`. `tests/loyalty-popup.spec.mjs` drives the real app in Chromium (bar copy and colour, sheet
geometry against the bottom edge, both card images, dismissal keeping the bar, CTA opening `/account`,
and both surfaces hidden for an account whose card is active).

The sandbox used to prepare this change has no browser and no route to the Playwright CDN, so the
browser specs were written and reviewed but not executed here; see
[`visual-verification.md`](visual-verification.md).
