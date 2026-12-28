import { test, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { studioDb, anon, productsQuery, rpc } from './studio-db.mjs';

const ORIGIN = 'https://studio-fixture.invalid';
let db;

test.beforeAll(async () => {
  db = await studioDb({ cycle: true });
});

test.afterAll(async () => {
  await db?.close();
});

async function transport(page) {
  await page.route(`${ORIGIN}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/rest/v1/', '');
    const body = request.postDataJSON?.() ?? undefined;
    const reply = (status, json) => route.fulfill({
      status,
      contentType: 'application/json',
      body: json === undefined ? '' : JSON.stringify(json),
    });
    try {
      const data = await anon(db, async (tx) => {
        if (path === 'products') return (await tx.query(productsQuery)).rows.map((row) => row.row);
        if (path === 'site_settings') return (await tx.query('select * from site_settings')).rows;
        if (path.startsWith('rpc/')) return rpc(tx, path.slice(4), body ?? {});
        throw new Error(`Unexpected endpoint: ${path}`);
      });
      await reply(200, data);
    } catch (error) {
      await reply(400, { message: error.message, code: error.code });
    }
  });
}

test('popup registration activates one Loyalty Card without subscribing the email', async ({ page }) => {
  await transport(page);
  await page.goto('/');
  const popup = page.getByTestId('loyalty-popup');
  await expect(popup).toBeVisible({ timeout: 10_000 });
  await popup.getByRole('button', { name: 'SIGN UP NOW' }).click();
  const email = 'browser-popup@example.test';
  await popup.getByLabel('Email address').fill(email.toUpperCase());
  await popup.getByRole('button', { name: 'ACTIVATE MY CARD' }).click();
  await expect(popup.getByRole('status')).toContainText('Loyalty Card is active');
  await expect(popup.getByRole('status')).toContainText('10% off your first order');

  const membership = await db.query(
    'select email, auth_user_id from loyalty_memberships where email=$1',
    [email],
  );
  assert.equal(membership.rows.length, 1);
  assert.equal(membership.rows[0].auth_user_id, null);
  assert.equal((await db.query('select count(*)::int n from newsletter_subscribers where email=$1', [email])).rows[0].n, 0);

  // A confirmed activation is a persistent dismissal, not a repeated popup.
  await page.reload();
  await expect(page.getByTestId('loyalty-popup')).toHaveCount(0);
});

test('Escape and backdrop dismissal do not activate a membership', async ({ page }) => {
  await transport(page);
  const before = (await db.query('select count(*)::int n from loyalty_memberships')).rows[0].n;
  await page.goto('/');
  const popup = page.getByTestId('loyalty-popup');
  await expect(popup).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await page.reload();
  await expect(popup).toHaveCount(0);

  // Clear only the popup preferences so the second dismissal path is exercised.
  await page.evaluate(() => {
    window.localStorage.removeItem('tws_loyalty_popup_dismissed_v1');
    window.sessionStorage.clear();
  });
  await page.reload();
  await expect(popup).toBeVisible({ timeout: 10_000 });
  await page.getByTestId('loyalty-popup-backdrop').click({ position: { x: 8, y: 8 } });
  await expect(popup).toHaveCount(0);
  await page.reload();
  await expect(popup).toHaveCount(0);
  assert.equal((await db.query('select count(*)::int n from loyalty_memberships')).rows[0].n, before);
});

test('popup fits a mobile viewport and only activation creates membership', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await transport(page);
  await page.goto('/');
  const popup = page.getByTestId('loyalty-popup');
  await expect(popup).toBeVisible({ timeout: 10_000 });
  const box = await popup.boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 361, `popup overflows mobile viewport: ${JSON.stringify(box)}`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'page has horizontal overflow');

  await popup.getByRole('button', { name: 'SIGN UP NOW' }).click();
  const email = 'browser-mobile@example.test';
  await popup.getByLabel('Email address').fill(email);
  assert.equal((await db.query('select count(*)::int n from loyalty_memberships where email=$1', [email])).rows[0].n, 0, 'opening the form must not activate a card');
  await popup.getByRole('button', { name: 'Close loyalty program popup' }).click();
  await expect(popup).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('loyalty-popup')).toHaveCount(0);
  assert.equal((await db.query('select count(*)::int n from loyalty_memberships where email=$1', [email])).rows[0].n, 0);
});
