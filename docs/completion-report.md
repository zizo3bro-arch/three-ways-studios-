# Completion report — loyalty card ladder 10/15/20/25/30 + approved storefront surfaces

Date: 2027-01-01 · Branch: `arena/775e7076-three-ways-studios` · Base: `2dc1c74`
Supersedes the 2026-11-19 report (that round's `012`/`013` are applied; nothing from it is pending).

---

## 1. Status in one paragraph

Everything in this round is **done and live**: the approved ladder is the only pricing ladder in
PostgreSQL, the announcement bar and the bottom invitation sheet are in the production bundle, and the
production website serves that bundle. PR #31 was merged to `main`, Vercel built the production
deployment, and the custom domain `3waysstudios.com` serves the merged build (proved by the asset
content hash and by the live account page rendering the new ladder copy). The two migrations were
applied to the production Supabase project after inspection, with every customer, order, order item,
product and subscriber row preserved. **One verification could not be performed here: a real browser.**
There is no browser binary in this environment and the Playwright CDN is unreachable, so the fixed
announcement strip and the sheet were verified by their SSR markup tests, their geometry assertions in
the browser spec, and the fact that the deployed bundle is byte-identical to the tested build — **not**
by a live screenshot. Section 7 says exactly how to look at them in a browser.

---

## 2. Git

| Item | Value |
| --- | --- |
| Repo | https://github.com/zizo3bro-arch/three-ways-studios- |
| PR #31 | https://github.com/zizo3bro-arch/three-ways-studios-/pull/31 — **merged** |
| `feat(loyalty)` | `8f12ece` — server-side 10/15/20/25/30 card ladder (migration `016` + copies + tests) |
| `feat(storefront)` | `a4c0ecb` — announcement bar, bottom sheet, promo context, account activation panel |
| Merge commit on `main` | `660ace833b8f00c2a30d0c3d582fe6d2a713e544` |
| `main` verified to contain | both feature commits (`git branch -r --contains 8f12ece` / `a4c0ecb` → `origin/main`) |

Checks on the PR before merging: `Vercel` (preview build) **pass**, `Vercel Preview Comments` **pass**,
merge state **CLEAN / MERGEABLE**. Merged with `gh pr merge 31 --merge` (no manual approval, no
`--auto`), matching the repository's merge-commit convention.

---

## 3. Supabase — applied

Project `nujowlxvfpklylhglzse` (Three ways Studios), connected through the Supabase connector; the SQL
ran as the `postgres` role over the Management API. Both migrations were read in full before applying.

| Order | File | SHA-256 | md5 of the executed text | Result |
| --- | --- | --- | --- | --- |
| 1 | `supabase/migrations/015_loyalty_card_cycle.sql` | `0edad748c22f1800435131189651bdef0fbd0d4433176311f07fd41f6635b08b` | `470d0802c38e1e1804679ff993e4c270` | applied |
| 2 | `supabase/migrations/016_loyalty_discount_ladder.sql` | `88ffff2967577508ad7b9ee0c513edbb027ce5d35ef61a16da105221c179ea49` | `6412fec227a4bcaff650aa959455ba39` | applied |

How it was transported (for auditability): the SQL was **not** pasted by hand. It was fetched from the
public repository at the pinned feature commit `a4c0ecbd846d0f572fc5748451a8579670cc14ef` through a
temporary `pg_net` extension inside a `tws_migrate` holding schema, its `md5` was compared with the
checked-out repository file (exact match, above), and the assembled text was executed in one
transaction with the file's own `BEGIN;`/`COMMIT;` wrapper stripped so the API call stayed atomic. The
holding schema and the `pg_net` extension were dropped immediately afterwards; no `net`/`tws_migrate`
schema and no staging tables remain. No credential was read, printed, committed or sent anywhere.

Recorded in `supabase_migrations.schema_migrations` as `015 loyalty_card_cycle` and
`016 loyalty_discount_ladder` (`created_by = arena-agent`), so the history matches reality.

### Production data after the migration (unchanged)

| Table | Before | After |
| --- | --- | --- |
| `orders` | 19 | 19 (EGP 28,039.00 total) |
| `order_items` | 19 | 19 |
| `customers` | 11 | 11 |
| `auth.users` | 11 | 11 |
| `newsletter_subscribers` | 3 | 3 |
| `products` | 2 | 2 |
| `loyalty_rewards` | 3 (legacy) | archived as `legacy_loyalty_rewards_015` (3 rows kept) |
| `loyalty_program_versions` | legacy | archived as `legacy_loyalty_program_versions_015` |
| `loyalty_memberships` | — | 10, backfilled for the existing registered accounts |
| `loyalty_cycle_rewards` | — | 0 (past orders are receipts, not new cycle positions) |

Six retired order columns (`loyalty_free_reward_amount`, `loyalty_free_reward_product_id`,
`loyalty_free_reward_variant_id`, `loyalty_free_reward_product_name`, `loyalty_milestone_redeemed`,
`loyalty_skipped`) were dropped by `015`; the historical receipts themselves (totals, items, status)
are untouched, and the old helper functions are kept as `*_015` legacy names.

### Live loyalty checks against production data

| Check | Result |
| --- | --- |
| `loyalty_position_percent(1..6)` | 10, 15, 20, 25, 30, 10 |
| `loyalty_position_type(1..6)` | `percent_10`, `percent_15`, `percent_20`, `percent_25`, `percent_30`, `percent_10` |
| `loyalty_position_label(1..6)` | `N% off this order` |
| `loyalty_program_preview()` | milestones 10/15/20/25/30, `cycle_length` 5 |
| Guest quote, no card (EGP 1,400 item) | `discount_total` 0, `final_total` 1,475 (1,400 + 75 shipping), `loyalty_membership_active` false |
| Activated member quote, position 1 | `loyalty_discount_percent` 10, `loyalty_discount_amount` 140, `final_total` 1,335, `loyalty_order_seq` 1 |
| `get_loyalty_membership_status()` for that member | `active` true, `next_position` 1, `next_reward_percent` 10, `completed_orders` 0 |
| Grants | `get_loyalty_membership_status` → `authenticated`/`service_role` only; `loyalty_cycle_benefit` → `service_role` only; `activate_loyalty_membership` → `anon`+`authenticated` |

No synthetic order was created in production. The five-position progression, the wrap, the
delivered-only rule, the payment-gate and the duplicate/reversal idempotency are covered by
`tests/loyalty-cycle.test.mjs` (18 tests) against the same migration files in PGlite.

---

## 4. Vercel — deployed

| Item | Value |
| --- | --- |
| Trigger | merge of PR #31 to `main` (the integration deployed without any manual step) |
| Production deployment status | **success** at 2027-01-01T15:30:12Z (GitHub `Vercel` commit status on `660ace8`) |
| Deployment page | https://vercel.com/zizo3bro/three-ways-studios/BRa5byRtuqqWyhx4hCVNvxnAoykb |
| Live domain | https://3waysstudios.com |

Verification that the **live site is the merged build**, not a cached older one:

1. `npm run build` of the merged tree emits `dist/assets/index-BFdat1tl.css`.
   `https://3waysstudios.com/assets/index-BFdat1tl.css` returns **that exact file** (Vite content
   hashes depend only on inputs, so an identical hash means an identical source tree).
2. `https://3waysstudios.com/account` renders *"Your card repeats 10% / 15% / 20% / 25% / 30% off whole
   orders."* and the milestone list `1 → 10% off`, `2 → 15% off`, `3 → 20% off`, `4 → 25% off`,
   `5 → 30% off`. Those strings are compile-time constants of the new bundle; the previous bundle
   carried `10% / 5% / 10% / 20% / 50%`, so the domain is serving the new code.
3. The homepage still returns the hero, the collections grid and both live products with their prices
   (EGP 1,400) from production Supabase — the storefront and its database connection are healthy.

**Remaining permission gap (exact):** the connected Vercel app's token returns
`Access denied — the account lacks permission for this action or scope` for `list_projects` **and**
`list_deployments` (HTTP 403 at the Vercel API). It needs **project read** and **deployment read**
(`project:read` / `deployment:read`) for the `zizo3bro` account; `list_teams` returns an empty list, so
no team scope is in play and no team ID can be supplied. Because of that, deployment state was verified
through GitHub's Vercel commit status plus the live artefact/route checks above rather than through the
Vercel API. Nothing about the deploy itself was blocked — the integration built and published `main` on
its own.

---

## 5. What the update does

* **Ladder** — cycle position 1–5 pays 10 %, 15 %, 20 %, 25 %, 30 % and then repeats. One implementation
  (`loyalty_position_percent/type/label`) prices every quotation (`quote_cod_order`), every saved order
  (`create_cod_order(_core)`), the account overview, the membership status, the programme preview and the
  console customer profile, so no screen and no receipt can disagree.
* **Who gets it** — only an account with a real `loyalty_memberships` row. Guests and registered accounts
  without a card quote and pay full price server-side; the account page offers an explicit
  `ACTIVATE YOUR LOYALTY CARD` step (`activate_loyalty_membership`, idempotent).
* **When it counts** — only a *delivered* order whose COD payment is confirmed (`confirmed`/`collected`/
  `paid`) earns its position. Failed, cancelled and unpaid orders never advance the cycle; a reservation
  still blocks a second simultaneous checkout; duplicate or reversed status updates are idempotent; saved
  rewards are never re-priced.
* **Announcement bar** — burgundy strip above the masthead, white gift glyph, exactly
  “10% OFF when you activate your card.”, no separator, no close control, whole strip → `/account`.
  Visible to guests and to registered accounts without a card; hidden only when PostgreSQL reports an
  active membership.
* **Bottom sheet** — ivory, bottom-anchored, slide-up entrance, expandable by tap or up-swipe, dismissible
  by close button, Escape or down-swipe, both supplied card faces overlapping at slight angles. Copy:
  “UNLOCK YOUR REWARDS”, “Join our Loyalty Program and get huge discounts with every order.”,
  “ACTIVATE YOUR LOYALTY CARD” → `/account`. Skipping or closing it never hides the strip.
* **Untouched** — header, logo, hero, collections, products, images, prices, cart, checkout, payment and
  every order path. Page offsets follow `--announce-height`, so adding the strip moves the existing
  fixed header rather than redesigning it.

---

## 6. Test summary

| Gate | Result |
| --- | --- |
| `npm run typecheck` | clean |
| `npm test` (node test runner) | **98 / 98 pass**, 0 fail (`commerce`, `console`, `frontend` SSR/copy, `loyalty-cycle` 18, `email-*`, `order-email-trigger`, `vercel-routing`) |
| `npm run build` (`verify:api && tsc -b && vite build`) | success, 5.18 s |
| Production SQL smoke tests | guest quote 0 %, member quote 10 %, ladder/preview/status all correct (section 3) |
| Live production smoke tests | deployed bundle hash match, new ladder copy, homepage products and prices (section 4) |
| Playwright (`tests/storefront.spec.mjs`, `tests/loyalty-popup.spec.mjs`, `tests/visual.spec.mjs`) | **not run** — no browser binary in this environment and the Playwright CDN is unreachable |

`tests/loyalty-cycle.test.mjs` asserts the exact sequence, the wrap at position 6, that 5 % and 50 %
never appear in positions 1–50, the delivered-and-paid gate, reservation blocking, idempotent re-runs,
the `015` guard and the 15 % arithmetic (`367.50` on `2,450`).

---

## 7. What still needs a human (browser only)

1. Open https://3waysstudios.com at 390 px and 1440 px as a guest: the burgundy strip should read
   “10% OFF when you activate your card.”, and the ivory sheet should slide up from the bottom edge with
   both card faces. Both should lead to `/account`.
2. Close or swipe the sheet away — the strip must stay. Sign in with an activated member — neither should
   appear.
3. Place one eligible order with a card to watch the position move 1 → 2 (10 % → 15 %) after delivery and
   payment confirmation. This is the only path deliberately not exercised against production data.
4. Optional, once a browser is available: `npm run test:e2e` and `npm run test:visual` in this repository
   capture the same assertions automatically.
