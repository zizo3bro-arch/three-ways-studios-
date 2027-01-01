import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { studioDb, anon, rpc } from './studio-db.mjs';

async function fixture({ fresh = false } = {}) {
  const db = await studioDb(fresh ? { freshCycle: true } : { cycle: true });
  const staffId = crypto.randomUUID();
  await db.query(
    `insert into auth.users(id,email,raw_user_meta_data) values
      ($1,'staff@example.test','{"full_name":"Studio Staff"}'::jsonb)`,
    [staffId]
  );
  await db.query('insert into admin_users(id,email) values($1,$2)', [staffId, 'staff@example.test']);
  await db.query('update product_variants set stock_quantity=100');

  const variants = (await db.query(
    `select v.id,p.slug from product_variants v join products p on p.id=v.product_id where v.size_name='L'`
  )).rows;
  const tee = variants.find((v) => v.slug === 'tws-signature-tee').id;
  const cross = variants.find((v) => v.slug === 'tws-cross-tee').id;
  const pants = variants.find((v) => v.slug === 'tws-wide-leg-pants').id;

  const asUser = (uid, name, args = {}) =>
    db.transaction(async (tx) => {
      await tx.exec('set local role authenticated');
      await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [uid]);
      return rpc(tx, name, args);
    });
  const asStaff = (name, args = {}) => asUser(staffId, name, args);
  const asGuest = (name, args = {}) => anon(db, (tx) => rpc(tx, name, args));
  const orderArgs = (email, items = [{ variant_id: tee, quantity: 1 }], extra = {}) => ({
    p_full_name: 'Cycle Customer', p_email: email, p_phone: '01012345678',
    p_governorate: 'Cairo', p_city: 'Maadi', p_address: '15 Test Street, Cairo',
    p_notes: '', p_items: items, p_promo_code: null, p_payment_method: 'COD',
    p_checkout_request_id: crypto.randomUUID(), ...extra,
  });
  const place = (email, items, extra = {}, uid = null) =>
    uid ? asUser(uid, 'create_cod_order', orderArgs(email, items, extra)) : asGuest('create_cod_order', orderArgs(email, items, extra));
  const quote = (email, items = [{ variant_id: tee, quantity: 1 }], uid = null) =>
    uid ? asUser(uid, 'quote_cod_order', { p_items: items, p_email: email, p_promo_code: null }) : asGuest('quote_cod_order', { p_items: items, p_email: email, p_promo_code: null });
  const complete = async (orderId, payment = 'collected') => {
    await asStaff('admin_update_order_payment', { p_order_id: orderId, p_payment_status: payment });
    await asStaff('admin_update_order_status', { p_order_id: orderId, p_new_status: 'delivered' });
  };
  const overview = (uid) => asUser(uid, 'get_customer_account_overview');
  return { db, staffId, tee, cross, pants, asUser, asStaff, asGuest, place, quote, complete, overview, orderArgs };
}

test('popup activation is real, idempotent, and first-order 10% applies to the entire mixed basket', async (t) => {
  const env = await fixture();
  const { db, tee, cross, pants, asGuest, place, quote } = env;
  t.after(() => db.close());
  const email = 'popup-cycle@example.test';

  await assert.rejects(asGuest('activate_loyalty_membership', { p_email: 'not-an-email' }), /valid email/);
  const first = await asGuest('activate_loyalty_membership', { p_email: email.toUpperCase() });
  assert.equal(first.already_active, false);
  assert.equal(first.first_order_reward_percent, 10);
  assert.equal(first.first_order_reward_unlocked, true);
  assert.equal(first.next_position_percent, 10);
  assert.equal((await db.query('select count(*)::int n from loyalty_memberships where email=$1', [email])).rows[0].n, 1);
  assert.equal((await db.query('select count(*)::int n from customers where email=$1', [email])).rows[0].n, 1);
  assert.equal((await db.query('select count(*)::int n from newsletter_subscribers where email=$1', [email])).rows[0].n, 0);

  const second = await asGuest('activate_loyalty_membership', { p_email: email });
  assert.equal(second.already_active, true);
  assert.equal(second.membership_id, first.membership_id);
  assert.equal((await db.query('select count(*)::int n from loyalty_memberships where email=$1', [email])).rows[0].n, 1);
  assert.equal((await db.query('select count(*)::int n from loyalty_cycle_rewards')).rows[0].n, 0);

  // Subscribe separately: the retired email-auto rule must not create another discount.
  await db.query('insert into newsletter_subscribers(email) values($1)', [email]);
  const items = [{ variant_id: tee, quantity: 2 }, { variant_id: cross, quantity: 1 }, { variant_id: pants, quantity: 1 }];
  const q = await quote(email, items);
  const subtotal = 2450 * 2 + 2450 + 2650;
  assert.equal(q.subtotal, subtotal);
  assert.equal(q.loyalty_discount_percent, 10);
  assert.equal(q.loyalty_discount_amount, subtotal * 0.10);
  assert.equal(q.email_discount_amount, 0);
  assert.equal(q.final_total, subtotal - subtotal * 0.10);

  const requestId = crypto.randomUUID();
  const saved = await place(email, items, { p_checkout_request_id: requestId });
  assert.equal(saved.loyalty_discount_percent, 10);
  assert.equal(saved.payment_status, 'pending');
  const duplicate = await place(email, items, { p_checkout_request_id: requestId });
  assert.equal(duplicate.order_id, saved.order_id);
  assert.equal((await db.query('select count(*)::int n from orders')).rows[0].n, 1);
  const reward = (await db.query('select abs_seq,cycle_position,percent,status,discount_amount from loyalty_cycle_rewards where order_id=$1', [saved.order_id])).rows[0];
  assert.deepEqual([reward.abs_seq, reward.cycle_position, reward.percent, reward.status], [1, 1, '10.00', 'reserved']);
});

test('the exact 10/15/20/25/30 ladder repeats and only delivered plus paid orders advance it', async (t) => {
  const env = await fixture();
  const { db, asGuest, place, quote, complete } = env;
  t.after(() => db.close());
  const email = 'ladder-cycle@example.test';
  await asGuest('activate_loyalty_membership', { p_email: email });
  const expected = [10, 15, 20, 25, 30, 10, 15];

  for (let i = 0; i < expected.length; i += 1) {
    const q = await quote(email);
    assert.equal(q.loyalty_order_seq, i + 1);
    assert.equal(q.loyalty_discount_percent, expected[i]);
    assert.equal(q.loyalty_discount_amount, 2450 * expected[i] / 100);
    const saved = await place(email);
    assert.equal(saved.loyalty_discount_percent, expected[i]);
    // A reserved slot cannot be claimed by a second checkout.
    const whileReserved = await quote(email);
    assert.equal(whileReserved.loyalty_next_reward_available, false);
    assert.equal(whileReserved.loyalty_discount_applied, false);
    assert.equal(whileReserved.loyalty_order_seq, null);
    assert.equal(whileReserved.loyalty_order_in_cycle, null);
    assert.equal(whileReserved.loyalty_discount_percent, 0);
    await complete(saved.order_id);
  }
  assert.equal((await db.query("select count(*)::int n from loyalty_cycle_rewards where status='redeemed'")).rows[0].n, expected.length);
  const next = await quote(email);
  assert.equal(next.loyalty_order_seq, expected.length + 1);
  assert.equal(next.loyalty_discount_percent, 20, 'order 8 is position 3 of the next cycle');
});

test('unpaid, refused, cancelled, pending and repeated delivery updates never double count', async (t) => {
  const env = await fixture();
  const { db, staffId, tee, asUser, asStaff, place, quote, complete } = env;
  t.after(() => db.close());
  const uid = crypto.randomUUID();
  const email = 'payment-gate@example.test';
  await db.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{\"full_name\":\"Payment Gate\"}'::jsonb)", [uid, email]);
  const order = (extra = {}) => place(email, [{ variant_id: tee, quantity: 1 }], extra, uid);
  const view = () => asUser(uid, 'get_customer_account_overview');

  const first = await order();
  await asStaff('admin_update_order_status', { p_order_id: first.order_id, p_new_status: 'delivered' });
  assert.equal((await view()).purchase_summary.completed_purchases, 0, 'delivered but unpaid does not count');
  await asStaff('admin_update_order_payment', { p_order_id: first.order_id, p_payment_status: 'collected' });
  assert.equal((await view()).purchase_summary.completed_purchases, 1);
  await asStaff('admin_update_order_status', { p_order_id: first.order_id, p_new_status: 'delivered' });
  assert.equal((await view()).purchase_summary.completed_purchases, 1, 'repeated delivery is idempotent');

  const second = await order();
  await asStaff('admin_update_order_status', { p_order_id: second.order_id, p_new_status: 'refused' });
  assert.equal((await view()).purchase_summary.completed_purchases, 1, 'refused does not count');
  const third = await order();
  await asStaff('admin_update_order_status', { p_order_id: third.order_id, p_new_status: 'cancelled' });
  assert.equal((await view()).purchase_summary.completed_purchases, 1, 'cancelled does not count');
  const fourth = await order();
  assert.equal((await view()).purchase_summary.completed_purchases, 1, 'pending does not count');
  await complete(fourth.order_id, 'paid');
  assert.equal((await view()).purchase_summary.completed_purchases, 2);
  const next = await quote(email, [{ variant_id: tee, quantity: 1 }], uid);
  assert.equal(next.loyalty_order_seq, 3);
  assert.equal(next.loyalty_discount_percent, 20);
});

test('customers have independent counters and guests cannot consume an auth-linked card', async (t) => {
  const env = await fixture();
  const { db, tee, asUser, asGuest, place, quote, complete } = env;
  t.after(() => db.close());
  const a = crypto.randomUUID();
  const b = crypto.randomUUID();
  await db.query("insert into auth.users(id,email) values($1,'a-cycle@example.test'),($2,'b-cycle@example.test')", [a, b]);
  const qa = await quote('a-cycle@example.test', [{ variant_id: tee, quantity: 1 }], a);
  const qb = await quote('b-cycle@example.test', [{ variant_id: tee, quantity: 1 }], b);
  assert.equal(qa.loyalty_discount_percent, 10);
  assert.equal(qb.loyalty_discount_percent, 10);
  const spoof = await asGuest('quote_cod_order', { p_items: [{ variant_id: tee, quantity: 1 }], p_email: 'a-cycle@example.test', p_promo_code: null });
  assert.equal(spoof.loyalty_discount_applied, false);
  const orderA = await place('a-cycle@example.test', [{ variant_id: tee, quantity: 1 }], {}, a);
  await complete(orderA.order_id);
  const nextA = await quote('a-cycle@example.test', [{ variant_id: tee, quantity: 1 }], a);
  const nextB = await quote('b-cycle@example.test', [{ variant_id: tee, quantity: 1 }], b);
  assert.equal(nextA.loyalty_discount_percent, 15);
  assert.equal(nextB.loyalty_discount_percent, 10);
});

test('payment reversal blocks the same position and reapplication does not skip it', async (t) => {
  const env = await fixture();
  const { db, asGuest, asStaff, place, quote, complete } = env;
  t.after(() => db.close());
  const email = 'payment-reversal@example.test';
  await asGuest('activate_loyalty_membership', { p_email: email });
  const first = await place(email);
  await complete(first.order_id);
  assert.equal((await quote(email)).loyalty_order_seq, 2);
  await asStaff('admin_update_order_payment', { p_order_id: first.order_id, p_payment_status: 'pending' });
  const blocked = await quote(email);
  assert.equal(blocked.loyalty_order_seq, null);
  assert.equal(blocked.loyalty_next_reward_available, false);
  assert.equal(blocked.loyalty_discount_applied, false);
  assert.equal((await db.query("select status from loyalty_cycle_rewards where order_id=$1", [first.order_id])).rows[0].status, 'reserved');
  await asStaff('admin_update_order_payment', { p_order_id: first.order_id, p_payment_status: 'confirmed' });
  assert.equal((await quote(email)).loyalty_order_seq, 2);
  assert.equal((await db.query("select status from loyalty_cycle_rewards where order_id=$1", [first.order_id])).rows[0].status, 'redeemed');
});

test('a released earlier slot cannot be reused beneath a later active reward', async (t) => {
  const env = await fixture();
  const { db, asGuest, asStaff, place, quote, complete } = env;
  t.after(() => db.close());
  const email = 'released-slot@example.test';
  await asGuest('activate_loyalty_membership', { p_email: email });
  const first = await place(email);
  await complete(first.order_id);
  const second = await place(email);
  await complete(second.order_id);
  assert.equal((await quote(email)).loyalty_order_seq, 3);

  await asStaff('admin_update_order_status', { p_order_id: first.order_id, p_new_status: 'cancelled' });
  const blocked = await quote(email);
  assert.equal(blocked.loyalty_next_reward_available, false);
  assert.equal(blocked.loyalty_order_seq, null);
  assert.equal(blocked.loyalty_discount_applied, false);
  const ordinary = await place(email);
  assert.equal(ordinary.loyalty_discount_amount, 0);

  await asStaff('admin_update_order_status', { p_order_id: second.order_id, p_new_status: 'cancelled' });
  const reopened = await quote(email);
  assert.equal(reopened.loyalty_order_seq, 1);
  assert.equal(reopened.loyalty_discount_percent, 10);
  const replacement = await place(email);
  assert.equal(replacement.loyalty_order_seq, 1);
  await assert.rejects(
    asStaff('admin_update_order_status', { p_order_id: first.order_id, p_new_status: 'confirmed' }),
    /duplicate key|unique/i,
  );
  assert.equal((await db.query('select status from orders where id=$1', [first.order_id])).rows[0].status, 'cancelled');
});

test('partial and full refunds update payment and cycle state without inventing payment', async (t) => {
  const env = await fixture();
  const { db, asGuest, asStaff, place, complete, quote } = env;
  t.after(() => db.close());
  const email = 'refund-cycle@example.test';
  await asGuest('activate_loyalty_membership', { p_email: email });
  const saved = await place(email);
  await complete(saved.order_id, 'confirmed');
  const total = Number((await db.query('select total_amount from orders where id=$1', [saved.order_id])).rows[0].total_amount);
  const partial = total / 2;
  await asStaff('admin_record_refund', {
    p_order_id: saved.order_id,
    p_amount: partial,
    p_reason: 'Partial refund fixture',
  });
  assert.equal((await db.query('select payment_status from orders where id=$1', [saved.order_id])).rows[0].payment_status, 'confirmed');
  assert.equal((await db.query('select status from loyalty_cycle_rewards where order_id=$1', [saved.order_id])).rows[0].status, 'redeemed');

  await asStaff('admin_record_refund', {
    p_order_id: saved.order_id,
    p_amount: total - partial,
    p_reason: 'Balance refund fixture',
  });
  assert.equal((await db.query('select payment_status from orders where id=$1', [saved.order_id])).rows[0].payment_status, 'refunded');
  assert.equal((await db.query('select status from loyalty_cycle_rewards where order_id=$1', [saved.order_id])).rows[0].status, 'released');
  assert.equal((await quote(email)).loyalty_discount_percent, 10);
  await assert.rejects(
    asStaff('admin_update_order_payment', { p_order_id: saved.order_id, p_payment_status: 'confirmed' }),
    /full refund is already recorded/,
  );
  // Even a direct service-role correction cannot make a fully refunded order
  // countable without removing the refund ledger first.
  await db.query("update orders set payment_status='confirmed' where id=$1", [saved.order_id]);
  assert.equal((await db.query('select status from loyalty_cycle_rewards where order_id=$1', [saved.order_id])).rows[0].status, 'released');

  await db.query('delete from order_refunds where order_id=$1', [saved.order_id]);
  assert.equal((await db.query('select payment_status from orders where id=$1', [saved.order_id])).rows[0].payment_status, 'confirmed');
  assert.equal((await db.query('select status from loyalty_cycle_rewards where order_id=$1', [saved.order_id])).rows[0].status, 'redeemed');

  const unpaid = await place(email);
  await assert.rejects(
    asStaff('admin_record_refund', {
      p_order_id: unpaid.order_id,
      p_amount: 1,
      p_reason: 'Payment has not been collected',
    }),
    /Only a paid order/,
  );
  await asStaff('admin_update_order_status', { p_order_id: unpaid.order_id, p_new_status: 'cancelled' });
  const unpaidTotal = Number((await db.query('select total_amount from orders where id=$1', [unpaid.order_id])).rows[0].total_amount);
  await asStaff('admin_record_refund', {
    p_order_id: unpaid.order_id,
    p_amount: unpaidTotal,
    p_reason: 'Unpaid cancellation fixture',
  });
  assert.equal((await db.query('select payment_status from orders where id=$1', [unpaid.order_id])).rows[0].payment_status, 'pending');
  await assert.rejects(
    asStaff('admin_update_order_status', { p_order_id: unpaid.order_id, p_new_status: 'confirmed' }),
    /fully refunded order cannot be reactivated/,
  );
});

test('registration and auth email changes keep one card and preserve completed rewards', async (t) => {
  const env = await fixture();
  const { db, tee, asUser, place, quote, complete } = env;
  t.after(() => db.close());
  const uid = crypto.randomUUID();
  const oldEmail = 'registered-cycle@example.test';
  const newEmail = 'registered-cycle-new@example.test';
  await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)', [uid, oldEmail, '{"full_name":"Registered Customer"}']);
  assert.equal((await db.query('select count(*)::int n from loyalty_memberships where auth_user_id=$1', [uid])).rows[0].n, 1);
  assert.equal((await db.query('select count(*)::int n from customers where auth_user_id=$1', [uid])).rows[0].n, 1);
  const order = await place(oldEmail, [{ variant_id: tee, quantity: 1 }], {}, uid);
  await complete(order.order_id);
  await db.query('update auth.users set email=$2 where id=$1', [uid, newEmail]);
  assert.equal((await db.query('select count(*)::int n from loyalty_memberships where auth_user_id=$1', [uid])).rows[0].n, 1);
  assert.equal((await db.query('select email from loyalty_memberships where auth_user_id=$1', [uid])).rows[0].email, newEmail);
  const status = await asUser(uid, 'get_loyalty_membership_status', { p_email: newEmail });
  assert.equal(status.active, true);
  assert.equal(status.completed_orders, 1);
  const next = await quote(newEmail, [{ variant_id: tee, quantity: 1 }], uid);
  assert.equal(next.loyalty_order_seq, 2);
  assert.equal(next.loyalty_discount_percent, 15);
  assert.equal((await db.query("select status from loyalty_cycle_rewards where order_id=$1", [order.order_id])).rows[0].status, 'redeemed');
});

test('documented fresh-install path has the cycle without legacy reward objects', async (t) => {
  const env = await fixture({ fresh: true });
  const { db, asGuest, quote } = env;
  t.after(() => db.close());
  const email = 'fresh-install@example.test';
  await asGuest('activate_loyalty_membership', { p_email: email });
  const q = await quote(email);
  assert.equal(q.loyalty_discount_percent, 10);
  assert.equal((await db.query("select to_regclass('public.loyalty_rewards') rewards, to_regclass('public.loyalty_program_versions') versions")).rows[0].rewards, null);
  assert.equal((await db.query("select to_regclass('public.loyalty_program_versions') versions")).rows[0].versions, null);
});

test('the full new-install migration chain ends with only the cycle schema', async (t) => {
  const db = await studioDb({ fullInstall: true });
  t.after(() => db.close());
  assert.equal((await db.query("select to_regclass('public.loyalty_memberships') as memberships, to_regclass('public.loyalty_rewards') as legacy")).rows[0].memberships, 'loyalty_memberships');
  assert.equal((await db.query("select to_regclass('public.loyalty_rewards') as legacy")).rows[0].legacy, null);
  assert.equal((await db.query("select to_regprocedure('public.admin_update_loyalty_program(numeric,numeric,timestamptz,text)') as old_rpc")).rows[0].old_rpc, null);
});

test('the down migration refuses an unsafe partial rollback', async (t) => {
  const db = await studioDb({ cycle: true });
  t.after(() => db.close());
  const before = (await db.query('select count(*)::int n from loyalty_cycle_rewards')).rows[0].n;
  await assert.rejects(
    db.exec(await readFile('supabase/migrations/015_loyalty_card_cycle.down.sql', 'utf8')),
    /intentionally disabled/
  );
  assert.equal((await db.query('select count(*)::int n from loyalty_cycle_rewards')).rows[0].n, before);
  assert.equal((await db.query("select to_regclass('public.loyalty_cycle_rewards') as rewards")).rows[0].rewards, 'loyalty_cycle_rewards');
});

test('015 removes the legacy schema without rewriting historical orders or importing old rewards', async (t) => {
  const db = await studioDb({ upgrade: true });
  t.after(() => db.close());
  const uid = crypto.randomUUID();
  const email = 'legacy-cleanup@example.test';
  await db.query('insert into auth.users(id,email) values($1,$2)', [uid, email]);
  const customer = (await db.query(
    `insert into customers(auth_user_id,full_name,email,phone,governorate,city,address)
     values($1,'Legacy Customer',$2,'01012345678','Cairo','Cairo','Test address')
     on conflict (email) do update set auth_user_id=excluded.auth_user_id returning id`,
    [uid, email],
  )).rows[0];
  const variant = (await db.query("select v.id from product_variants v join products p on p.id=v.product_id where p.slug='tws-signature-tee' and size_name='L'")).rows[0].id;
  const order = (await db.query(
    `insert into orders(order_reference,customer_id,auth_user_id,customer_name,customer_email,
      customer_phone,governorate,city,delivery_address,subtotal,total_amount,status,
      loyalty_free_reward_amount,loyalty_free_reward_product_name,loyalty_milestone_redeemed)
     values('TWS-LEGACY-001',$1,$2,'Legacy Customer',$3,'01012345678','Cairo','Cairo','Test address',
      1400,1400,'delivered',1400,'Denim bootcut',5) returning id,total_amount`,
    [customer.id, uid, email],
  )).rows[0];
  await db.query(
    `insert into loyalty_rewards(auth_user_id,milestone_seq,reward_type,order_id,status)
     values($1,5,'free_pants',$2,'reserved')`,
    [uid, order.id],
  );

  await db.exec(await readFile('supabase/migrations/015_loyalty_card_cycle.sql', 'utf8'));
  const removed = await db.query(
    `select to_regclass('public.loyalty_rewards') as rewards,
      to_regclass('public.loyalty_reward_redemptions') as redemptions,
      to_regclass('public.loyalty_program_versions') as versions`,
  );
  assert.deepEqual(removed.rows[0], { rewards: null, redemptions: null, versions: null });
  const archivedTables = await db.query(
    `select to_regclass('public.legacy_loyalty_rewards_015') as rewards,
      to_regclass('public.legacy_loyalty_reward_redemptions_015') as redemptions,
      to_regclass('public.legacy_loyalty_program_versions_015') as versions`
  );
  assert.deepEqual(archivedTables.rows[0], {
    rewards: 'legacy_loyalty_rewards_015',
    redemptions: 'legacy_loyalty_reward_redemptions_015',
    versions: 'legacy_loyalty_program_versions_015',
  });
  assert.equal((await db.query(
    `select reward_type,status from public.legacy_loyalty_rewards_015 where order_id=$1`, [order.id]
  )).rows[0].reward_type, 'free_pants');
  const archivedOrder = (await db.query(
    `select loyalty_free_reward_amount,loyalty_free_reward_product_name,loyalty_milestone_redeemed
     from public.legacy_order_loyalty_015 where order_id=$1`, [order.id]
  )).rows[0];
  assert.equal(Number(archivedOrder.loyalty_free_reward_amount), 1400);
  assert.equal(archivedOrder.loyalty_free_reward_product_name, 'Denim bootcut');
  assert.equal(archivedOrder.loyalty_milestone_redeemed, 5);
  assert.equal((await db.query('select loyalty_model from orders where id=$1', [order.id])).rows[0].loyalty_model, 'legacy');
  assert.equal((await db.query(
    `select count(*)::int n from information_schema.columns
     where table_schema='public' and table_name='orders'
       and column_name like 'loyalty_free_reward%'`,
  )).rows[0].n, 0);
  assert.equal((await db.query(
    `select count(*)::int n from pg_proc p join pg_namespace n on n.oid=p.pronamespace
     where n.nspname='public'
       and p.proname in ('loyalty_is_pants','loyalty_reward_type_for_seq','loyalty_slot_taken')`,
  )).rows[0].n, 0);
  assert.equal((await db.query('select total_amount from orders where id=$1', [order.id])).rows[0].total_amount, '1400.00');
  assert.equal((await db.query('select payment_status from orders where id=$1', [order.id])).rows[0].payment_status, 'pending');
  assert.equal((await db.query('select count(*)::int n from loyalty_cycle_rewards')).rows[0].n, 0);

  const quote = await db.transaction(async (tx) => {
    await tx.exec('set local role authenticated');
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [uid]);
    return rpc(tx, 'quote_cod_order', {
      p_items: [{ variant_id: variant, quantity: 1 }], p_email: email, p_promo_code: null,
    });
  });
  assert.equal(quote.loyalty_discount_percent, 10, 'the old reserved reward does not block the new first reward');
  const overview = await db.transaction(async (tx) => {
    await tx.exec('set local role authenticated');
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [uid]);
    return rpc(tx, 'get_customer_account_overview');
  });
  assert.equal(overview.purchase_summary.completed_purchases, 0, 'an old delivered order has no new payment confirmation');
  assert.equal('loyalty_free_reward_amount' in overview.orders[0], false);
});

test('015 keeps legacy checkout signatures compatible without reviving Free-Pair pricing', async (t) => {
  const env = await fixture();
  const { db, tee, asGuest, orderArgs } = env;
  t.after(() => db.close());
  const email = 'legacy-wire@example.test';
  await asGuest('activate_loyalty_membership', { p_email: email });

  const legacyQuote = await asGuest('quote_cod_order', {
    p_items: [{ variant_id: tee, quantity: 1 }],
    p_email: email,
    p_promo_code: null,
    p_redeem_free_reward: true,
  });
  assert.equal(legacyQuote.loyalty_discount_percent, 10);
  assert.equal(legacyQuote.loyalty_discount_amount, 245);

  const requestId = crypto.randomUUID();
  const legacyOrder = await asGuest('create_cod_order', {
    ...orderArgs(email, [{ variant_id: tee, quantity: 1 }], { p_checkout_request_id: requestId }),
    p_redeem_free_reward: true,
  });
  assert.equal(legacyOrder.loyalty_discount_percent, 10);
  assert.equal(legacyOrder.loyalty_discount_amount, 245);
  const duplicate = await asGuest('create_cod_order', {
    ...orderArgs(email, [{ variant_id: tee, quantity: 1 }], { p_checkout_request_id: requestId }),
    p_redeem_free_reward: true,
  });
  assert.equal(duplicate.order_id, legacyOrder.order_id);
  assert.equal((await db.query('select count(*)::int n from orders')).rows[0].n, 1);
  assert.equal((await db.query(
    `select count(*)::int n from pg_proc p join pg_namespace n on n.oid=p.pronamespace
     where n.nspname='public' and p.proname='create_cod_order_core'
       and pg_get_function_identity_arguments(p.oid) like '%p_redeem_free_reward boolean%'`,
  )).rows[0].n, 1);
});

test('015 reapplication preserves new customers, orders and cycle ledger rows', async (t) => {
  const env = await fixture();
  const { db, asGuest, place, complete } = env;
  t.after(() => db.close());
  const email = 'reapply-cycle@example.test';
  await asGuest('activate_loyalty_membership', { p_email: email });
  const saved = await place(email);
  await complete(saved.order_id);
  const before = {
    customers: (await db.query('select count(*)::int n from customers')).rows[0].n,
    orders: (await db.query('select count(*)::int n from orders')).rows[0].n,
    rewards: (await db.query('select count(*)::int n from loyalty_cycle_rewards')).rows[0].n,
  };
  await db.exec(await readFile('supabase/migrations/015_loyalty_card_cycle.sql', 'utf8'));
  const after = {
    customers: (await db.query('select count(*)::int n from customers')).rows[0].n,
    orders: (await db.query('select count(*)::int n from orders')).rows[0].n,
    rewards: (await db.query('select count(*)::int n from loyalty_cycle_rewards')).rows[0].n,
  };
  assert.deepEqual(after, before);
  assert.equal((await db.query('select status from loyalty_cycle_rewards where order_id=$1', [saved.order_id])).rows[0].status, 'redeemed');
});

test('016 installs the approved 10/15/20/25/30 ladder and wraps it at five', async (t) => {
  const env = await fixture();
  const { db } = env;
  t.after(() => db.close());
  const ladder = (
    await db.query(
      `select g as position, public.loyalty_position_percent(g) as percent,
         public.loyalty_position_type(g) as reward_type,
         public.loyalty_position_label(g) as label
       from generate_series(1,10) as g order by g`,
    )
  ).rows;
  assert.deepEqual(ladder.map((row) => Number(row.percent)), [10, 15, 20, 25, 30, 10, 15, 20, 25, 30]);
  assert.deepEqual(
    ladder.map((row) => row.reward_type),
    [
      'percent_10', 'percent_15', 'percent_20', 'percent_25', 'percent_30',
      'percent_10', 'percent_15', 'percent_20', 'percent_25', 'percent_30',
    ],
  );
  assert.deepEqual(
    ladder.map((row) => row.label),
    [
      '10% off this order', '15% off this order', '20% off this order',
      '25% off this order', '30% off this order',
      '10% off this order', '15% off this order', '20% off this order',
      '25% off this order', '30% off this order',
    ],
  );
  // The retired interim percentages cannot be produced at any position.
  assert.equal((await db.query(
    `select count(*)::int n from generate_series(1,50) as g
     where public.loyalty_position_percent(g) in (5,50)`,
  )).rows[0].n, 0);
  // The read-only console preview follows the same helpers.
  const preview = await anon(db, (tx) => rpc(tx, 'loyalty_program_preview'));
  assert.deepEqual(preview.milestones.map((milestone) => Number(milestone.percent)), [10, 15, 20, 25, 30]);
});

test('016 is a re-runnable ladder-only change that never re-prices saved rewards', async (t) => {
  const env = await fixture();
  const { db, asGuest, place, complete } = env;
  t.after(() => db.close());
  const email = 'ladder-reapply@example.test';
  await asGuest('activate_loyalty_membership', { p_email: email });
  const first = await place(email);
  assert.equal(first.loyalty_discount_percent, 10);
  await complete(first.order_id);
  const second = await place(email);
  assert.equal(second.loyalty_discount_percent, 15);
  assert.equal(second.loyalty_discount_amount, 367.5);
  // Settle the reservation so the third position is genuinely next.
  await complete(second.order_id);
  const before = {
    orders: (await db.query('select count(*)::int n from orders')).rows[0].n,
    customers: (await db.query('select count(*)::int n from customers')).rows[0].n,
    rewards: (await db.query('select count(*)::int n from loyalty_cycle_rewards')).rows[0].n,
    totals: (await db.query('select sum(total_amount)::numeric n from orders')).rows[0].n,
  };
  await db.exec(await readFile('supabase/migrations/016_loyalty_discount_ladder.sql', 'utf8'));
  const after = {
    orders: (await db.query('select count(*)::int n from orders')).rows[0].n,
    customers: (await db.query('select count(*)::int n from customers')).rows[0].n,
    rewards: (await db.query('select count(*)::int n from loyalty_cycle_rewards')).rows[0].n,
    totals: (await db.query('select sum(total_amount)::numeric n from orders')).rows[0].n,
  };
  assert.deepEqual(after, before);
  const saved = await db.query(
    'select percent, cycle_position, status from loyalty_cycle_rewards where order_id=$1',
    [second.order_id],
  );
  assert.equal(Number(saved.rows[0].percent), 15);
  assert.equal(saved.rows[0].cycle_position, 2);
  // Progress is unchanged and the third position is now 20%.
  const nextQuote = await asGuest('quote_cod_order', {
    p_items: [{ variant_id: env.tee, quantity: 1 }],
    p_email: email,
    p_promo_code: null,
  });
  assert.equal(nextQuote.loyalty_order_seq, 3);
  assert.equal(nextQuote.loyalty_discount_percent, 20);
});

test('016 refuses to run before the 015 cycle exists', async (t) => {
  const db = await studioDb();
  t.after(() => db.close());
  await assert.rejects(
    db.exec(await readFile('supabase/migrations/016_loyalty_discount_ladder.sql', 'utf8')),
    /Apply 015_loyalty_card_cycle\.sql before 016_loyalty_discount_ladder\.sql\./,
  );
  // The migration opens a transaction, so clear the aborted block explicitly.
  await db.exec('rollback').catch(() => {});
  assert.equal((await db.query("select to_regclass('public.loyalty_cycle_rewards') as t")).rows[0].t, null);
});

test('the 016 down migration restores the interim ladder without touching saved receipts', async (t) => {
  const env = await fixture();
  const { db, asGuest, place } = env;
  t.after(() => db.close());
  const email = 'ladder-rollback@example.test';
  await asGuest('activate_loyalty_membership', { p_email: email });
  const saved = await place(email);
  const total = (await db.query('select total_amount from orders where id=$1', [saved.order_id])).rows[0].total_amount;
  await db.exec(await readFile('supabase/migrations/016_loyalty_discount_ladder.down.sql', 'utf8'));
  assert.deepEqual(
    (await db.query('select public.loyalty_position_percent(g) as p from generate_series(1,5) as g order by g'))
      .rows.map((row) => Number(row.p)),
    [10, 5, 10, 20, 50],
  );
  assert.equal(
    (await db.query('select total_amount from orders where id=$1', [saved.order_id])).rows[0].total_amount,
    total,
  );
  assert.equal((await db.query('select count(*)::int n from loyalty_cycle_rewards')).rows[0].n, 1);
});
