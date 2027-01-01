/**
 * The approved loyalty promo surfaces: the burgundy announcement bar and the
 * ivory bottom invitation sheet.
 *
 * Runs against the real repository SQL in a disposable PostgreSQL and only
 * substitutes the Supabase HTTP transport, so "hidden after activation" means
 * a real `loyalty_memberships` row — not a stored click.
 */
import { test, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { studioDb, anon, productsQuery, rpc } from './studio-db.mjs';

const ORIGIN = 'https://studio-fixture.invalid';
const MEMBER = { id: crypto.randomUUID(), email: 'promo-member@example.test', name: 'Promo Member' };
let db;

test.beforeAll(async () => {
  db = await studioDb({ cycle: true });
});

test.afterAll(async () => {
  await db?.close();
});

function session() {
  const expiresAt = Math.floor(Date.now() / 1000) + 60 * 60 * 24;
  return {
    access_token: 'fixture-access-token',
    token_type: 'bearer',
    expires_in: 86400,
    expires_at: expiresAt,
    refresh_token: 'fixture-refresh-token',
    user: {
      id: MEMBER.id,
      aud: 'authenticated',
      role: 'authenticated',
      email: MEMBER.email,
      email_confirmed_at: new Date().toISOString(),
      created_at: '2026-02-14T10:00:00Z',
      updated_at: new Date().toISOString(),
      app_metadata: { provider: 'email', providers: ['email'] },
      user_metadata: { full_name: MEMBER.name },
      identities: [],
    },
  };
}

async function transport(page) {
  await page.route(`${ORIGIN}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const body = request.postDataJSON?.() ?? undefined;
    const reply = (status, json) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: json === undefined ? '' : JSON.stringify(json),
      });

    if (url.pathname.startsWith('/auth/v1/')) {
      if (url.pathname.endsWith('/user')) return reply(200, session().user);
      if (url.pathname.endsWith('/logout')) return reply(204);
      return reply(200, session());
    }

    const path = url.pathname.replace('/rest/v1/', '');
    try {
      const data = await db.transaction(async (tx) => {
        if (path === 'products') {
          await tx.exec('set local role anon');
          return (await tx.query(productsQuery)).rows.map((row) => row.row);
        }
        if (path === 'site_settings') {
          await tx.exec('set local role anon');
          return (await tx.query('select * from site_settings')).rows;
        }
        if (path.startsWith('rpc/')) {
          await tx.exec('set local role authenticated');
          await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [MEMBER.id]);
          const name = path.slice(4);
          if (name === 'register_customer_account') {
            return (
              await tx.query('select public.register_customer_account($1) as r', [
                body?.p_full_name ?? null,
              ])
            ).rows[0].r;
          }
          return rpc(tx, name, body ?? {});
        }
        throw new Error(`Unexpected endpoint: ${path}`);
      });
      await reply(200, data);
    } catch (error) {
      await reply(400, { message: error.message, code: error.code });
    }
  });
}

const memberships = async () =>
  (await db.query('select count(*)::int n from loyalty_memberships')).rows[0].n;

test('the announcement bar is exact, opens the account page, and survives a skipped sheet', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await transport(page);
  const before = await memberships();
  await page.goto('/');

  const bar = page.getByTestId('loyalty-announcement-bar');
  await expect(bar).toBeVisible();
  await expect(bar).toContainText('10% OFF when you activate your card.');
  // Burgundy strip, gift glyph, no separate close control.
  const barStyle = await bar.evaluate((node) => {
    const computed = getComputedStyle(node);
    return { background: computed.backgroundColor, height: node.getBoundingClientRect().height };
  });
  assert.equal(barStyle.background, 'rgb(138, 4, 23)');
  assert.ok(barStyle.height >= 40 && barStyle.height <= 46, `bar height ${barStyle.height}`);
  await expect(bar.locator('svg')).toHaveCount(1);
  await expect(bar.getByRole('button')).toHaveCount(0);
  assert.equal(await bar.locator('a').getAttribute('href'), '/account');

  // The sheet slides up by itself, is compact, and touches the bottom edge.
  const sheet = page.getByTestId('loyalty-popup');
  await expect(sheet).toBeVisible({ timeout: 10_000 });
  const box = await sheet.boundingBox();
  assert.ok(box, 'sheet has a box');
  assert.ok(box.y + box.height >= 843, `sheet must reach the bottom edge: ${JSON.stringify(box)}`);
  assert.ok(box.height <= 560, `sheet must stay compact: ${box.height}`);
  assert.ok(box.x >= 0 && box.x + box.width <= 391, `sheet overflows the viewport: ${JSON.stringify(box)}`);
  await expect(sheet).toContainText('UNLOCK YOUR REWARDS');
  await expect(sheet).toContainText(
    'Join our Loyalty Program and get huge discounts with every order.'
  );
  await expect(sheet.getByTestId('loyalty-popup-cta')).toContainText('ACTIVATE YOUR LOYALTY CARD');
  // Both supplied card faces, artwork unaltered.
  await expect(sheet.locator('img[src="/images/loyalty-card-back.png"]')).toBeVisible();
  await expect(sheet.locator('img[src="/images/loyalty-card-front.png"]')).toBeVisible();
  // The retired discount table and restart notice are gone.
  await expect(sheet).not.toContainText('After Order 5');
  await expect(sheet).not.toContainText('New Card');
  await expect(sheet.locator('ol, table')).toHaveCount(0);
  // No horizontal overflow anywhere on the page.
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

  // Escape dismisses the sheet and must not touch the bar or the database.
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(bar).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('loyalty-announcement-bar')).toBeVisible();
  await expect(page.getByTestId('loyalty-popup')).toHaveCount(0);
  assert.equal(await memberships(), before, 'dismissing must not create a membership');
});

test('swipe down closes the sheet, the handle expands it, and the bar stays', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await transport(page);
  const before = await memberships();
  await page.goto('/');
  const sheet = page.getByTestId('loyalty-popup');
  await expect(sheet).toBeVisible({ timeout: 10_000 });

  const handle = page.getByTestId('loyalty-popup-handle');
  await handle.click();
  await expect(sheet).toHaveAttribute('data-expanded', 'true');
  await expect(page.getByTestId('loyalty-popup-expanded')).toBeVisible();
  await handle.click();
  await expect(sheet).toHaveAttribute('data-expanded', 'false');

  const box = await sheet.boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const start = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + 20) };
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: start.x, y: start.y }],
  });
  for (let step = 1; step <= 10; step += 1) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: start.x, y: start.y + step * 12 }],
    });
    await new Promise((resolve) => setTimeout(resolve, 16));
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();

  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId('loyalty-announcement-bar')).toBeVisible();
  assert.equal(await memberships(), before);
});

test('the sheet CTA opens the existing customer account page with the corrected ladder', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await transport(page);
  await page.goto('/');
  const sheet = page.getByTestId('loyalty-popup');
  await expect(sheet).toBeVisible({ timeout: 10_000 });
  await page.getByTestId('loyalty-popup-cta').click();
  await page.waitForURL('**/account');
  await expect(page.getByText('Sign in to see your rewards card.')).toBeVisible();
  await expect(page.getByText('10% / 15% / 20% / 25% / 30%')).toBeVisible();
  // There is no separate loyalty route: the CTA is the account page.
  await expect(page.getByTestId('loyalty-popup')).toHaveCount(0);
  await expect(page.getByTestId('loyalty-announcement-bar')).toBeVisible();
});

test('the bar and the sheet stay hidden for an account with an activated card', async ({ page }) => {
  await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3::jsonb) on conflict (id) do nothing', [
    MEMBER.id,
    MEMBER.email,
    JSON.stringify({ full_name: MEMBER.name }),
  ]);
  const active = await db.query('select count(*)::int n from loyalty_memberships where auth_user_id=$1', [
    MEMBER.id,
  ]);
  assert.equal(active.rows[0].n, 1, 'registration creates exactly one card');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript((value) => {
    window.localStorage.setItem('tws-customer-auth', value);
  }, JSON.stringify(session()));
  await transport(page);
  await page.goto('/');
  await expect(page.getByTestId('loyalty-announcement-bar')).toHaveCount(0);
  await expect(page.getByTestId('loyalty-popup')).toHaveCount(0);

  // A guest in a fresh context still sees both surfaces.
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await expect(page.getByTestId('loyalty-announcement-bar')).toBeVisible();
  await expect(page.getByTestId('loyalty-popup')).toBeVisible({ timeout: 10_000 });
});

test('the sheet stays compact and centred on a desktop viewport', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await transport(page);
  await page.goto('/');
  const sheet = page.getByTestId('loyalty-popup');
  await expect(sheet).toBeVisible({ timeout: 10_000 });
  const box = await sheet.boundingBox();
  assert.ok(box.width <= 460, `desktop sheet must stay compact: ${box.width}`);
  const centre = box.x + box.width / 2;
  assert.ok(Math.abs(centre - 640) <= 2, `desktop sheet must be centred: ${centre}`);
  assert.ok(box.y + box.height >= 899, 'desktop sheet must reach the bottom edge');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
});
