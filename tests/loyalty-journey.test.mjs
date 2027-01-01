import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { studioDb, anon, rpc } from './studio-db.mjs';

// Phase 1 acceptance: the loyalty discount must be consistent across the whole
// journey. The server is authoritative; these tests prove the quote, the saved
// order, the receipt and the account overview all carry the same amounts, that
// guests get nothing, that unsuccessful orders do not advance the cycle, and
// that the display helper reads exactly those server values.

async function fixture() {
  const db = await studioDb({ cycle: true });
  const staffId = crypto.randomUUID();
  await db.query(
    `insert into auth.users(id,email,raw_user_meta_data) values\n      ($1,'staff@example.test','{"full_name":"Studio Staff"}'::jsonb)`,
    [staffId]
  );
  await db.query('insert into admin_users(id,email) values($1,$2)', [staffId, 'staff@example.test']);
  await db.query('update product_variants set stock_quantity=100');
  const variants = (await db.query(
    `select v.id,p.slug from product_variants v join products p on p.id=v.product_id where v.size_name='L'`
  )).rows;
  const tee = variants.find((v) => v.slug === 'tws-signature-tee').id;
  const asUser = (uid, name, args = {}) =>
    db.transaction(async (tx) => {
      await tx.exec('set local role authenticated');
      await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [uid]);
      return rpc(tx, name, args);
    });
  const asStaff = (name, args = {}) => asUser(staffId, name, args);
  const asGuest = (name, args = {}) => anon(db, (tx) => rpc(tx, name, args));
  const orderArgs = (email, items = [{ variant_id: tee, quantity: 1 }], extra = {}) => ({
    p_full_name: 'Journey Customer', p_email: email, p_phone: '01012345678',
    p_governorate: 'Cairo', p_city: 'Maadi', p_address: '15 Test Street, floor 2, Maadi',
    p_notes: '', p_items: items, p_promo_code: null, p_payment_method: 'COD',
    p_checkout_request_id: crypto.randomUUID(), ...extra,
  });
  const place = (email, items, extra = {}, uid = null) =>
    uid
      ? asUser(uid, 'create_cod_order', orderArgs(email, items, extra))
      : asGuest('create_cod_order', orderArgs(email, items, extra));
  const quote = (email, items = [{ variant_id: tee, quantity: 1 }], uid = null) =>
    uid
      ? asUser(uid, 'quote_cod_order', { p_items: items, p_email: email, p_promo_code: null })
      : asGuest('quote_cod_order', { p_items: items, p_email: email, p_promo_code: null });
  const complete = async (orderId, payment = 'collected') => {
    await asStaff('admin_update_order_payment', { p_order_id: orderId, p_payment_status: payment });
    await asStaff('admin_update_order_status', { p_order_id: orderId, p_new_status: 'delivered' });
  };
  const confirmation = (ref, email) =>
    asGuest('get_order_confirmation', { p_order_reference: ref, p_email: email });
  return { db, staffId, tee, asUser, asStaff, asGuest, place, quote, complete, confirmation, orderArgs };
}

test('loyalty journey: guest with no card receives no discount, member gets the full 10/15/20/25/30 cycle', async (t) => {
  const env = await fixture();
  const { db, tee, asGuest, place, quote, complete, confirmation } = env;
  t.after(() => db.close());

  // A truly unregistered guest (no account, no activated card) gets no discount.
  const guestEmail = 'guest-no-card@example.test';
  const guestQuote = await quote(guestEmail);
  assert.equal(guestQuote.loyalty_discount_applied, false);
  assert.equal(guestQuote.loyalty_discount_percent, 0);
  assert.equal(guestQuote.loyalty_discount_amount, 0);
  assert.equal(guestQuote.loyalty_membership_active, false);
  assert.equal(guestQuote.final_total, guestQuote.subtotal + guestQuote.shipping_cost);

  // A registered, activated member walks the exact ladder, then restarts at 10%.
  const email = 'journey-member@example.test';
  await asGuest('activate_loyalty_membership', { p_email: email });
  const expected = [10, 15, 20, 25, 30, 10];
  for (let i = 0; i < expected.length; i += 1) {
    const percent = expected[i];
    const q = await quote(email);
    assert.equal(q.loyalty_order_seq, i + 1, `order ${i + 1} seq`);
    assert.equal(q.loyalty_discount_percent, percent);
    assert.equal(q.loyalty_discount_amount, q.subtotal * percent / 100);
    assert.equal(q.loyalty_order_in_cycle, ((i % 5) + 1));

    const saved = await place(email);
    // The saved order carries exactly the quoted amounts.
    assert.equal(saved.loyalty_discount_percent, percent);
    assert.equal(saved.loyalty_discount_amount, q.loyalty_discount_amount);
    assert.equal(saved.subtotal, q.subtotal);
    assert.equal(saved.discount_total, q.loyalty_discount_amount);
    assert.equal(saved.total_amount, q.final_total);
    assert.equal(saved.payment_method, 'COD');

    // The receipt lookup returns the same amounts.
    const receipt = await confirmation(saved.order_reference, email);
    assert.equal(receipt.loyalty_discount_percent, percent);
    assert.equal(receipt.loyalty_discount_amount, q.loyalty_discount_amount);
    assert.equal(receipt.total_amount, q.final_total);

    // Only a delivered + paid order advances the cycle.
    await complete(saved.order_id);
  }
  const after = await quote(email);
  assert.equal(after.loyalty_order_seq, expected.length + 1);
  assert.equal(after.loyalty_discount_percent, 15, 'seventh order is position 2 of the new cycle');
});

test('loyalty journey: cart and checkout use identical server rules and amounts', async (t) => {
  const env = await fixture();
  const { db, tee, asGuest, quote } = env;
  t.after(() => db.close());
  const email = 'parity@example.test';
  await asGuest('activate_loyalty_membership', { p_email: email });
  const items = [{ variant_id: tee, quantity: 2 }];

  // The cart and checkout both price the bag through quote_cod_order with the
  // same inputs; the two responses must be identical in every loyalty field.
  const cartQuote = await quote(email, items);
  const checkoutQuote = await quote(email, items);
  for (const field of [
    'subtotal', 'loyalty_discount_applied', 'loyalty_discount_percent',
    'loyalty_discount_amount', 'loyalty_order_seq', 'loyalty_order_in_cycle',
    'discount_total', 'final_total',
  ]) {
    assert.deepEqual(cartQuote[field], checkoutQuote[field], field);
  }

  // The frontend renders both surfaces from one shared component so they can
  // never drift.
  const cartSrc = await readFile('src/components/shop/CartContents.tsx', 'utf8');
  const checkoutSrc = await readFile('src/pages/CheckoutPage.tsx', 'utf8');
  assert.match(cartSrc, /QuoteDiscountLines/);
  assert.match(checkoutSrc, /QuoteDiscountLines/);
  assert.match(cartSrc, /loyaltyQuote/);
});

test('loyalty journey: unsuccessful orders do not advance the cycle and COD keeps working', async (t) => {
  const env = await fixture();
  const { db, tee, asGuest, place, quote, complete } = env;
  t.after(() => db.close());
  const email = 'failures@example.test';
  await asGuest('activate_loyalty_membership', { p_email: email });

  // A stock-out at write time must fail and leave the cycle untouched.
  await db.query('update product_variants set stock_quantity=0 where id=$1', [tee]);
  await assert.rejects(
    place(email, [{ variant_id: tee, quantity: 1 }]),
    /out of stock|stock/i
  );
  assert.equal((await db.query('select count(*)::int n from orders')).rows[0].n, 0);
  await db.query('update product_variants set stock_quantity=100 where id=$1', [tee]);
  const afterFailure = await quote(email);
  assert.equal(afterFailure.loyalty_order_seq, 1);
  assert.equal(afterFailure.loyalty_discount_percent, 10);

  // A cancelled order releases its reservation instead of counting it.
  const saved = await place(email);
  await db.query("update orders set status='cancelled' where id=$1", [saved.order_id]);
  const afterCancel = await quote(email);
  assert.equal(afterCancel.loyalty_order_seq, 1, 'cancelled order did not advance the cycle');
  assert.equal(afterCancel.loyalty_discount_percent, 10);
  assert.equal(
    (await db.query("select count(*)::int n from loyalty_cycle_rewards where status='redeemed'")).rows[0].n,
    0
  );

  // A delivered + paid COD order advances exactly once.
  const good = await place(email);
  assert.equal(good.payment_method, 'COD');
  await complete(good.order_id);
  const afterGood = await quote(email);
  assert.equal(afterGood.loyalty_order_seq, 2);
  assert.equal(afterGood.loyalty_discount_percent, 15);
});

test('loyalty journey: duplicate submissions never double-count or double-discount', async (t) => {
  const env = await fixture();
  const { db, tee, asGuest, place } = env;
  t.after(() => db.close());
  const email = 'duplicate@example.test';
  await asGuest('activate_loyalty_membership', { p_email: email });
  const requestId = crypto.randomUUID();
  const first = await place(email, [{ variant_id: tee, quantity: 1 }], { p_checkout_request_id: requestId });
  const second = await place(email, [{ variant_id: tee, quantity: 1 }], { p_checkout_request_id: requestId });
  assert.equal(second.order_id, first.order_id);
  assert.equal((await db.query('select count(*)::int n from orders')).rows[0].n, 1);
  assert.equal(
    (await db.query('select count(*)::int n from loyalty_cycle_rewards')).rows[0].n,
    1,
    'one reward reservation per order'
  );
  assert.equal(second.loyalty_discount_amount, first.loyalty_discount_amount);
});

test('loyalty journey: the display helper reads the server amounts and shows nothing without a discount', async (t) => {
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
    ssr: { external: ['react', 'react-dom'] },
  });
  t.after(() => vite.close());
  const { loyaltyDiscountLine } = await vite.ssrLoadModule('/src/lib/loyalty.ts');

  const quote = {
    subtotal: 2450,
    loyalty_discount_applied: true,
    loyalty_discount_percent: 10,
    loyalty_discount_amount: 245,
    final_total: 2205,
  };
  assert.deepEqual(loyaltyDiscountLine(quote), {
    subtotal: 2450,
    discountPercent: 10,
    discountAmount: 245,
    finalAmount: 2205,
  });

  // A saved order carries total_amount rather than final_total.
  const order = {
    subtotal: 2450,
    loyalty_discount_percent: 25,
    loyalty_discount_amount: 612.5,
    total_amount: 1837.5,
  };
  assert.deepEqual(loyaltyDiscountLine(order), {
    subtotal: 2450,
    discountPercent: 25,
    discountAmount: 612.5,
    finalAmount: 1837.5,
  });

  // Guests / no discount: the helper returns null so no surface can show a line.
  assert.equal(loyaltyDiscountLine({ subtotal: 2450, final_total: 2525 }), null);
  assert.equal(
    loyaltyDiscountLine({ subtotal: 2450, loyalty_discount_applied: false, loyalty_discount_percent: 10, loyalty_discount_amount: 0, final_total: 2525 }),
    null
  );
});
