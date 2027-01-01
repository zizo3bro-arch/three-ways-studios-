import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

test('frontend: order tracking, fixed loyalty cycle, discount UI, catalog, and page CSS', async (t) => {
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
    resolve: { alias: { 'react-router-dom': 'react-router' } },
    ssr: { external: ['react', 'react-dom'] },
  });
  t.after(() => vite.close());

  const { MemoryRouter } = await vite.ssrLoadModule('react-router');

  const { ORDER_TRACKING_STEPS, resolveTrackingStage } = await vite.ssrLoadModule(
    '/src/lib/orderTracking.ts'
  );
  const { OrderTrackingResult } = await vite.ssrLoadModule(
    '/src/components/account/OrderTrackingResult.tsx'
  );
  const { AboutPage } = await vite.ssrLoadModule('/src/pages/AboutPage.tsx');
  const { HeroSection } = await vite.ssrLoadModule('/src/components/home/HeroSection.tsx');
  const { SiteSettingsProvider } = await vite.ssrLoadModule('/src/context/SiteSettingsContext.tsx');
  const { WishlistProvider } = await vite.ssrLoadModule('/src/context/WishlistContext.tsx');
  const { UIProvider } = await vite.ssrLoadModule('/src/context/UIContext.tsx');
  const { LoyaltyPromoProvider } = await vite.ssrLoadModule(
    '/src/context/LoyaltyPromoContext.tsx'
  );
  const { ProductPlate } = await vite.ssrLoadModule('/src/components/shop/ProductPlate.tsx');

  // 1. Verify all 4 required Order Tracking stages map accurately
  assert.deepEqual(
    ORDER_TRACKING_STEPS.map((s) => [s.step, s.label, s.description]),
    [
      [1, 'Accepted', 'Order accepted.'],
      [2, 'Preparing', 'Order is being prepared.'],
      [3, 'Ready / Not Shipped', 'Order has not left yet.'],
      [4, 'Out for Delivery', 'Order is on its way.'],
    ]
  );
  assert.equal(resolveTrackingStage('pending').label, 'Accepted');
  assert.equal(resolveTrackingStage('confirmed').label, 'Accepted');
  assert.equal(resolveTrackingStage('processing').label, 'Preparing');
  assert.equal(resolveTrackingStage('ready').label, 'Ready / Not Shipped');
  assert.equal(resolveTrackingStage('shipped').label, 'Out for Delivery');
  assert.equal(resolveTrackingStage('delivered').is_completed, true);
  assert.equal(resolveTrackingStage('cancelled').is_cancelled, true);

  // Render OrderTrackingResult for Ready / Not Shipped stage and verify real status HTML
  const trackedHtml = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(OrderTrackingResult, {
        lookupEmail: 'amina@example.test',
        order: {
          order_reference: 'TWS-2026-ABCDEF123456',
          status: 'ready',
          tracking: resolveTrackingStage('ready'),
          payment_method: 'COD',
          subtotal: 1400,
          shipping_cost: 75,
          email_discount_amount: 0,
          loyalty_discount_amount: 140,
          promo_discount_amount: 0,
          discount_total: 140,
          applied_promo_code: null,
          total_amount: 1335,
          city: 'Maadi',
          governorate: 'Cairo',
          created_at: '2026-11-19T12:00:00Z',
          items: [
            {
              product_name: 'Denim bootcut',
              product_slug: 'denim-bootcut',
              product_image: null,
              color_name: 'Blue',
              color_hex: '#1e3a5f',
              size_name: 'M',
              unit_price: 1400,
              quantity: 1,
              line_total: 1400,
            },
          ],
        },
      })
    )
  );
  assert.match(trackedHtml, /TWS-2026-ABCDEF123456/);
  assert.match(trackedHtml, /1\. Accepted/);
  assert.match(trackedHtml, /2\. Preparing/);
  assert.match(trackedHtml, /3\. Ready \/ Not Shipped/);
  assert.match(trackedHtml, /Order has not left yet\./);
  assert.match(trackedHtml, /4\. Out for Delivery/);
  assert.match(trackedHtml, /Open confirmation/);

  // 2. Verify Collection / Products views do not arbitrarily hide products with .slice(0, 4)
  const piecesSrc = await readFile('src/components/home/PiecesSection.tsx', 'utf8');
  const navbarSrc = await readFile('src/components/layout/Navbar.tsx', 'utf8');
  const collectionsSrc = await readFile('src/pages/CollectionsPage.tsx', 'utf8');
  assert.equal(piecesSrc.includes('.slice(0, 4)'), false);
  assert.equal(navbarSrc.includes('.slice(0, 4)'), false);
  assert.equal(collectionsSrc.includes('<ProductPlate'), true);

  // Verify 6 distinct products all render cleanly in ProductPlate without truncation
  const sixProductsHtml = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(
        WishlistProvider,
        null,
        React.createElement(
          UIProvider,
          null,
          Array.from({ length: 6 }, (_, idx) =>
            React.createElement(ProductPlate, {
              key: `prod-${idx + 1}`,
              index: idx,
              product: {
                id: `00000000-0000-4000-8000-00000000000${idx + 1}`,
                name: `Studio Piece 0${idx + 1}`,
                slug: `studio-piece-0${idx + 1}`,
                description: 'Heavyweight denim',
                fabric_info: '100% Cotton',
                fit_info: 'Relaxed',
                care_instructions: 'Wash cold',
                price: 1400 + idx * 50,
                original_price: null,
                category: 'Pants',
                collection_name: '2026 Collection',
                is_new_arrival: true,
                is_best_seller: false,
                is_trending: false,
                is_featured: true,
                is_published: true,
                sort_order: idx,
                created_at: '2026-11-19T00:00:00Z',
                updated_at: '2026-11-19T00:00:00Z',
                images: [],
                variants: [],
              },
            })
          )
        )
      )
    )
  );
  for (let i = 1; i <= 6; i++) {
    assert.match(sixProductsHtml, new RegExp(`Studio Piece 0${i}`));
    assert.match(sixProductsHtml, new RegExp(`/product/studio-piece-0${i}`));
  }

  // 3. Verify Hero & Product Details vertical spacing adjustments in src/index.css
  const css = await readFile('src/index.css', 'utf8');
  // Hero height increased on mobile & desktop while HeroSection markup stays intact
  assert.match(css, /\.campaign-paint\s*\{[^}]*height:\s*clamp\(202px,\s*50vw,\s*446px\)/);
  assert.match(css, /@media\s*\(min-width:\s*920px\)\s*\{\s*\.campaign-paint\s*\{\s*height:\s*clamp\(412px,\s*38\.5vw,\s*640px\)/);
  const heroHtml = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(SiteSettingsProvider, null, React.createElement(HeroSection))
    )
  );
  assert.match(heroHtml, /campaign-paint/);
  assert.match(heroHtml, /Scroll down/);
  assert.match(heroHtml, /SHOP NOW/);

  // Product Details vertical spacing increased cleanly
  assert.match(css, /\.piece-spread\s*\{[^}]*padding-top:\s*calc\(var\(--header\)\s*\+\s*clamp\(20px,\s*3vw,\s*46px\)\)/);
  assert.match(css, /\.gallery-frame\s*\{[^}]*height:\s*clamp\(368px,\s*50vw,\s*768px\)/);
  assert.match(css, /\.option-row\s*\{[^}]*padding-block:\s*clamp\(16px,\s*2\.2vw,\s*26px\)/);

  // 4. Verify simplified AboutPage renders cleanly with #fit and #service anchors preserved
  const aboutHtml = renderToStaticMarkup(
    React.createElement(MemoryRouter, null, React.createElement(AboutPage))
  );
  assert.match(aboutHtml, /id="fit"/);
  assert.match(aboutHtml, /id="service"/);
  assert.match(aboutHtml, /Three Ways Studios/);
  assert.equal(aboutHtml.includes('above a fabric merchant'), false);

  // 5. Verify AccountPage renders personal account access, loyalty card, discount options, and order tracking
  const { CartProvider } = await vite.ssrLoadModule('/src/context/CartContext.tsx');
  const { CustomerAuthProvider } = await vite.ssrLoadModule('/src/context/CustomerAuthContext.tsx');
  const { AccountPage } = await vite.ssrLoadModule('/src/pages/AccountPage.tsx');
  const accountHtml = renderToStaticMarkup(
    React.createElement(
      SiteSettingsProvider,
      null,
      React.createElement(
        WishlistProvider,
        null,
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/account'] },
          React.createElement(
            UIProvider,
            null,
            React.createElement(
              CustomerAuthProvider,
              null,
              React.createElement(
                LoyaltyPromoProvider,
                null,
                React.createElement(
                  CartProvider,
                  null,
                  React.createElement(AccountPage)
                )
              )
            )
          )
        )
      )
    )
  );
  // Signed out, the page states what the card is and the exact ladder, without
  // pretending anyone has progress.
  assert.match(accountHtml, /Sign in to see your rewards card\./);
  assert.match(accountHtml, /10% \/ 15% \/ 20% \/ 25% \/ 30%/);
  assert.match(accountHtml, /Only delivered orders with confirmed payment count/);
  assert.match(accountHtml, /10% off/);
  assert.match(accountHtml, /20% off/);
  assert.match(accountHtml, /30% off/);
  assert.match(accountHtml, /acct-ladder--signout/);
  assert.doesNotMatch(accountHtml, /free pair|free pants|One pair free/i);
  // An unauthenticated visitor is never shown somebody else's progress numbers.
  assert.doesNotMatch(accountHtml, /\d+\/5/);
  // Signed-out visitors get the ladder only; the signed-in account body carries
  // order tracking and order cards, so those are asserted on the component.
  const bodySource = await readFile('src/components/account/CustomerAccountBody.tsx', 'utf8');
  assert.match(bodySource, /Track an order/);
  assert.match(bodySource, /Order number \(Reference\)/);
  assert.match(bodySource, /Email on the order/);
  assert.match(bodySource, /My orders/);

  // The provided two-sided artwork renders as one accessible 3D-flipping card.
  const accountSourceForCard = await readFile('src/components/account/CustomerAccountBody.tsx', 'utf8');
  const { LoyaltyCard } = await vite.ssrLoadModule('/src/components/account/LoyaltyCard.tsx');
  const cardHtml = renderToStaticMarkup(
    React.createElement(LoyaltyCard, {
      memberName: 'Test Member',
      email: 'member@example.test',
      progress: 2,
    })
  );
  assert.match(cardHtml, /loyalty-card-3d/);
  assert.match(cardHtml, /loyalty-card-input/);
  assert.match(cardHtml, /loyalty-card-label/);
  // Back face is first in the DOM so it is what the customer sees initially.
  assert.ok(
    cardHtml.indexOf('loyalty-card-back.png') < cardHtml.indexOf('loyalty-card-front.png'),
    'the stamp/back face must render first'
  );
  assert.match(cardHtml, /loyalty-card-back\.png/);
  assert.match(cardHtml, /loyalty-card-front\.png/);
  assert.match(cardHtml, /<strong>2<\/strong>/);
  assert.match(cardHtml, /\/ 5/);
  assert.match(cardHtml, /orders counted/);
  // Cards start on the BACK face: the front transform class must be absent
  // from the server-rendered markup, and the back face must be first.
  assert.doesNotMatch(cardHtml, /lw-card-3d is-front/);
  assert.match(cardHtml, /data-side="back"/);
  // Five circles, driven by real progress: 2 complete, 3 empty.
  for (let i = 1; i <= 5; i += 1) {
    assert.match(cardHtml, new RegExp(`data-testid="loyalty-circle-${i}"`));
  }
  assert.equal((cardHtml.match(/data-complete="true"/g) || []).length, 2);
  assert.equal((cardHtml.match(/data-complete="false"/g) || []).length, 3);

  // The artwork must never be gated behind the loyalty request.
  const pendingHtml = renderToStaticMarkup(
    React.createElement(LoyaltyCard, {
      memberName: 'Test Member',
      email: 'member@example.test',
      progress: 0,
      pending: true,
    })
  );
  assert.match(pendingHtml, /loyalty-card-back\.png/);
  assert.match(pendingHtml, /Checking your orders/);
  // While pending, the visible readout never claims a count (the alt text may
  // still describe the card, so match the rendered progress element only).
  assert.doesNotMatch(pendingHtml, /<strong>\d+<\/strong> of 5 orders completed/);
  // Pending never fakes progress: every circle is still empty.
  assert.equal((pendingHtml.match(/data-complete="true"/g) || []).length, 0);
  for (const [asset, expected] of [
    ['public/images/loyalty-card-back.png', [1344, 788]],
    ['public/images/loyalty-card-front.png', [1343, 781]],
  ]) {
    const png = await readFile(asset);
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], expected);
    assert.equal(png[25], 6, 'cropped card keeps transparent pixels around its rounded corners');
  }
  // Regression: a `filter` on the flipping element silently forces
  // transform-style to flat, which paints BOTH faces at once and shows the
  // mirrored back artwork instead of the front. The shadow must sit on the
  // face images, never on .loyalty-card-3d.
  const flipStart = css.indexOf('.lw-card-3d {');
  assert.ok(flipStart > -1, '.lw-card-3d rule must exist');
  const flipBlock = css.slice(flipStart, css.indexOf('.lw-card-3d.is-front {', flipStart));
  assert.doesNotMatch(flipBlock, /filter\s*:/, '.lw-card-3d must not use filter');
  // The faces may carry the shadow, but must never flatten the 3D context.
  assert.match(css, /backface-visibility:\s*hidden/);
  assert.match(css, /transform-style:\s*preserve-3d/);
  assert.match(css, /backface-visibility:\s*hidden/);
  // The artwork must be visible before the loyalty request resolves.
  assert.match(accountSourceForCard, /pending=\{overviewLoading && !overview\}/);
  // A completed-but-empty response must produce a real state, not a spinner.
  assert.match(accountSourceForCard, /overviewEmpty/);
  assert.match(accountSourceForCard, /15000/);

  assert.match(css, /perspective:\s*\d+px/);
  assert.match(css, /\.lw-card-3d\.is-front \{\s*transform:\s*rotateY\(180deg\);?\s*\}/);
  assert.match(css, /\.lw-card-face--front \{\s*transform:\s*rotateY\(180deg\);?\s*\}/);

  // Checkout and account copy describe only the fixed percentage cycle.
  const checkoutSource = await readFile('src/pages/CheckoutPage.tsx', 'utf8');
  assert.match(checkoutSource, /LOYALTY_LADDER_THEN/);
  assert.doesNotMatch(checkoutSource, /p_redeem_free_reward|free[_ -]reward|free pair|free pants/i);

  const accountSource = await readFile('src/components/account/CustomerAccountBody.tsx', 'utf8');
  assert.match(accountSource, /Only delivered orders with confirmed payment count/);
  assert.doesNotMatch(accountSource, /never expires|never use it up|Forfeited|free pair|free pants/i);

  // The auto-flip is a one-shot: guarded by a ref, skipped for reduced motion,
  // and it must start from the back face.
  const cardSource = await readFile('src/components/account/LoyaltyCard.tsx', 'utf8');
  assert.match(cardSource, /prefers-reduced-motion: reduce/);
  assert.match(cardSource, /played\.current/, 'auto-flip must run at most once');
  const autoRevealDelay = Number(
    (cardSource.match(/setTimeout\(\s*\(\)\s*=>[\s\S]{0,200}?\},\s*(\d+)\s*\)/) || [])[1]
  );
  assert.ok(
    autoRevealDelay >= 700 && autoRevealDelay <= 1200,
    `auto-flip must wait roughly 700-1200ms before revealing the front (found ${autoRevealDelay})`
  );
  assert.match(cardSource, /useState\(false\)/, 'card starts on the back face');
  assert.match(cardSource, /data-complete=\{done \? 'true' : 'false'\}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);

  // Delivery alone is insufficient: the history card explains the payment gate.
  const orderCardSource = await readFile('src/components/account/AccountOrderCard.tsx', 'utf8');
  assert.match(orderCardSource, /Counts once delivered and payment is confirmed/);
  assert.match(orderCardSource, /Counts once payment is confirmed/);
  assert.match(orderCardSource, /Not counted toward your loyalty card/);
  assert.match(orderCardSource, /Historical order — not imported into the new card/);
  assert.match(orderCardSource, /No card reward attached to this order/);

  const { AccountOrderCard } = await vite.ssrLoadModule('/src/components/account/AccountOrderCard.tsx');
  const renderOrderCard = (overrides) => renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(AccountOrderCard, {
        email: 'member@example.test',
        order: {
          order_id: 'order-1',
          order_reference: 'TWS-2026-TEST0001',
          created_at: '2026-11-19T12:00:00Z',
          status: 'delivered',
          tracking: resolveTrackingStage('delivered'),
          payment_status: 'confirmed',
          subtotal: 1400,
          shipping_cost: 75,
          loyalty_discount_percent: 0,
          loyalty_order_in_cycle: null,
          total_amount: 1475,
          items: [],
          is_completed: true,
          ...overrides,
        },
      })
    )
  );
  const legacyOrderHtml = renderOrderCard({
    loyalty_model: 'legacy', loyalty_order_seq: 5, loyalty_discount_percent: 20,
    loyalty_discount_amount: 280, total_amount: 1195,
  });
  assert.match(legacyOrderHtml, /Historical order — not imported into the new card/);
  assert.doesNotMatch(legacyOrderHtml, /Counted toward your loyalty card/);
  const unrewardedOrderHtml = renderOrderCard({
    loyalty_model: null, loyalty_order_seq: null, loyalty_discount_amount: 0,
  });
  assert.match(unrewardedOrderHtml, /No card reward attached to this order/);
  assert.doesNotMatch(unrewardedOrderHtml, /Counted toward your loyalty card/);
  const cycleOrderHtml = renderOrderCard({
    loyalty_model: 'cycle', loyalty_order_seq: 1, loyalty_order_in_cycle: 1,
    loyalty_discount_percent: 10, loyalty_discount_amount: 140, total_amount: 1335,
  });
  assert.match(cycleOrderHtml, /Counted toward your loyalty card/);
  assert.match(cycleOrderHtml, /Subtotal/);
  assert.match(cycleOrderHtml, /EGP 1,400/);
  assert.match(cycleOrderHtml, /Loyalty Card reward/);
  assert.match(cycleOrderHtml, /10% off/);
  assert.match(cycleOrderHtml, /EGP 140/);
  assert.match(cycleOrderHtml, /Delivery/);
  assert.match(cycleOrderHtml, /EGP 75/);
  assert.match(cycleOrderHtml, /Total paid/);
  assert.match(cycleOrderHtml, /EGP 1,335/);

  const { QuoteDiscountLines } = await vite.ssrLoadModule('/src/components/shop/QuoteDiscountLines.tsx');
  const discountHtml = renderToStaticMarkup(
    React.createElement(
      'dl',
      null,
      React.createElement(QuoteDiscountLines, {
        quote: {
          subtotal: 1400,
          loyalty_discount_applied: true,
          loyalty_discount_percent: 10,
          loyalty_discount_amount: 140,
          loyalty_order_in_cycle: 1,
          email_discount_amount: 0,
          promo_discount_amount: 0,
          final_total: 1335,
        },
      })
    )
  );
  assert.match(discountHtml, /Loyalty Card reward/);
  assert.match(discountHtml, /position 1 of 5/);
  assert.match(discountHtml, /10% off/);
  assert.match(discountHtml, /EGP 140/);
  const guestDiscountHtml = renderToStaticMarkup(
    React.createElement(
      'dl',
      null,
      React.createElement(QuoteDiscountLines, {
        quote: {
          subtotal: 1400,
          loyalty_discount_applied: false,
          loyalty_discount_percent: 0,
          loyalty_discount_amount: 0,
          email_discount_amount: 0,
          promo_discount_amount: 0,
          final_total: 1475,
        },
      })
    )
  );
  assert.doesNotMatch(guestDiscountHtml, /Loyalty Card reward/);

  // Progress and the next reward come from the server, never a local counter.
  assert.match(accountSource, /loyalty\?\.progress_in_cycle \?\? 0/);
  assert.match(accountSource, /nextReward\?\.available/);
  assert.doesNotMatch(accountSource, /unlockedFromProgress/);
  assert.doesNotMatch(accountSource, /progressCount\s*=\s*[0-9]/);
  assert.doesNotMatch(accountSource, /progress=\{[0-9]/);
});

test('frontend: approved announcement bar and bottom loyalty sheet', async (t) => {
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
    resolve: { alias: { 'react-router-dom': 'react-router' } },
    ssr: { external: ['react', 'react-dom'] },
  });
  t.after(() => vite.close());
  const { MemoryRouter } = await vite.ssrLoadModule('react-router');
  const { CustomerAuthProvider } = await vite.ssrLoadModule('/src/context/CustomerAuthContext.tsx');
  const { LoyaltyPromoProvider } = await vite.ssrLoadModule('/src/context/LoyaltyPromoContext.tsx');
  const { LoyaltyAnnouncementBar } = await vite.ssrLoadModule(
    '/src/components/loyalty/LoyaltyAnnouncementBar.tsx'
  );

  // ——— the single ladder shared by copy and the server helpers ———
  const ladder = await vite.ssrLoadModule('/src/lib/loyalty.ts');
  assert.deepEqual([...ladder.LOYALTY_LADDER_PERCENTS], [10, 15, 20, 25, 30]);
  assert.equal(ladder.LOYALTY_CYCLE_LENGTH, 5);
  assert.equal(ladder.LOYALTY_LADDER_SLASH, '10% / 15% / 20% / 25% / 30%');
  assert.equal(
    ladder.LOYALTY_LADDER_THEN,
    '10% off your first order, then 15% / 20% / 25% / 30%.'
  );
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6, 7].map((position) => ladder.loyaltyPercentForPosition(position)),
    [10, 15, 20, 25, 30, 10, 15]
  );
  assert.deepEqual(
    ladder.LOYALTY_LADDER_STEPS.map((step) => step.reward),
    ['10% off', '15% off', '20% off', '25% off', '30% off']
  );

  // ——— announcement bar markup ———
  const barHtml = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      { initialEntries: ['/shop'] },
      React.createElement(
        CustomerAuthProvider,
        null,
        React.createElement(LoyaltyPromoProvider, null, React.createElement(LoyaltyAnnouncementBar))
      )
    )
  );
  assert.match(barHtml, /data-testid="loyalty-announcement-bar"/);
  assert.match(barHtml, /10% OFF when you activate your card\./);
  assert.match(barHtml, /href="\/account"/);
  assert.match(barHtml, /loyalty-bar-icon/);
  // No close control and no separator furniture: the strip only ends with a card.
  assert.doesNotMatch(barHtml, /aria-label="Close/i);
  assert.doesNotMatch(barHtml, /loyalty-bar-separator/);

  const barSource = await readFile('src/components/loyalty/LoyaltyAnnouncementBar.tsx', 'utf8');
  // Hidden only by a server-confirmed membership, never by local dismissal.
  assert.match(barSource, /const visible = !authLoading && !checking && !memberActive;/);
  assert.doesNotMatch(barSource, /popupDismissed/);
  assert.match(barSource, /tws-has-announcement/);

  // ——— bottom sheet markup and behaviour ———
  const sheetSource = await readFile('src/components/loyalty/LoyaltyPopup.tsx', 'utf8');
  assert.match(sheetSource, /UNLOCK YOUR <span>REWARDS<\/span>/);
  assert.match(
    sheetSource,
    /Join our Loyalty Program and get huge discounts with every order\./
  );
  assert.match(sheetSource, /ACTIVATE YOUR LOYALTY CARD/);
  // The CTA and the bar both open the existing Customer Account page.
  assert.match(sheetSource, /to="\/account"/);
  // Both supplied card faces are shown together, artwork preserved.
  assert.match(sheetSource, /\/images\/loyalty-card-back\.png/);
  assert.match(sheetSource, /\/images\/loyalty-card-front\.png/);
  assert.match(sheetSource, /width=\{1344\}\s+height=\{788\}/);
  assert.match(sheetSource, /width=\{1343\}\s+height=\{781\}/);
  // The retired order-by-order table and "new card" copy are gone.
  assert.doesNotMatch(sheetSource, /After Order 5|New Card|new card/i);
  assert.doesNotMatch(sheetSource, /LADDER|ladder-table|milestone/i);
  // The old in-popup email activation form is retired in favour of the account.
  assert.doesNotMatch(sheetSource, /activateLoyaltyMembership|loyalty-popup-form|<form/);
  // A real membership hides it; a click does not.
  assert.match(sheetSource, /memberActive \|\| popupDismissed/);

  const css = await readFile('src/index.css', 'utf8');
  // Burgundy strip, ivory sheet anchored to the bottom edge.
  assert.match(css, /\.loyalty-bar \{[^}]*background: #8a0417/s);
  assert.match(css, /\.loyalty-sheet \{[^}]*inset: auto 0 0/s);
  assert.match(css, /\.loyalty-sheet \{[^}]*background: #f7efe4/s);
  assert.match(css, /@keyframes loyalty-sheet-in \{\s*from \{\s*transform: translate3d\(0, 104%, 0\)/);
  assert.match(css, /border-radius: 22px 22px 0 0/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
  assert.match(css, /\.loyalty-sheet-card--artwork \{[^}]*transform: rotate\(-6\.5deg\)/s);
  assert.match(css, /\.loyalty-sheet-card--wordmark \{[^}]*transform: rotate\(6\.5deg\)/s);
  assert.match(css, /html\.tws-has-announcement \{\s*--announce-height: 42px;/);
  // The strip must move the fixed masthead and the page offset together.
  assert.match(css, /--header: calc\(var\(--nav-height\) \+ var\(--announce-height\)\)/);
  assert.match(css, /\.masthead \{\s*position: fixed;\s*inset: var\(--announce-height\) 0 auto;/);
  assert.match(css, /prefers-reduced-motion: reduce[^}]*\.loyalty-sheet/s);

  // ——— no surface still prints a retired percentage ———
  for (const file of [
    'src/components/account/CustomerAccountBody.tsx',
    'src/components/account/LoyaltyCard.tsx',
    'src/components/admin/AdminCustomersTab.tsx',
    'src/components/admin/AdminLoyaltyProgrammePanel.tsx',
    'src/pages/CheckoutPage.tsx',
    'src/components/loyalty/LoyaltyPopup.tsx',
    'src/types/database.ts',
  ]) {
    const text = await readFile(file, 'utf8');
    assert.doesNotMatch(text, /percent_5\b/, `${file} still uses the retired percent_5 reward type`);
    assert.doesNotMatch(text, /percent_50\b/, `${file} still uses the retired percent_50 reward type`);
    assert.doesNotMatch(
      text,
      /5% \/ 10% \/ 20% \/ 50%|10% \/ 5% \/ 10% \/ 20% \/ 50%/,
      `${file} still prints the retired ladder`
    );
  }
  const appSource = await readFile('src/App.tsx', 'utf8');
  assert.match(appSource, /<LoyaltyPromoProvider>/);
  assert.match(appSource, /<LoyaltyAnnouncementBar \/>/);
  assert.match(appSource, /<LoyaltyPopup \/>/);
});
