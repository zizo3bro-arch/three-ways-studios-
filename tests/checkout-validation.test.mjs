import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

// The checkout validation rules are a pure module so the exact same logic
// gates the submit button, the click-to-validate path and these tests.
async function load() {
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
    ssr: { external: ['react', 'react-dom'] },
  });
  const mod = await vite.ssrLoadModule('/src/lib/checkoutValidation.ts');
  return { ...mod, vite };
}

const valid = {
  fullName: 'Layla Mansour',
  phone: '+20 101 234 5678',
  email: 'layla@example.test',
  governorate: 'Cairo',
  city: 'Maadi',
  address: '15 Test Street, floor 2, Maadi',
};

test('checkout validation: empty form reports every required field in field order', async (t) => {
  const { validateDeliveryDetails, DELIVERY_FIELD_ORDER, vite } = await load();
  t.after(() => vite.close());
  const errors = validateDeliveryDetails({
    fullName: '',
    phone: '',
    email: '',
    governorate: '',
    city: '',
    address: '',
  });
  assert.deepEqual(Object.keys(errors), DELIVERY_FIELD_ORDER);
  assert.equal(errors.fullName, 'Full name is required.');
  assert.equal(errors.phone, 'Phone number is required.');
  assert.equal(errors.email, 'Email address is required.');
  assert.equal(errors.governorate, 'Select your governorate.');
  assert.equal(errors.city, 'City is required.');
  assert.equal(errors.address, 'Address is required.');
});

test('checkout validation: partial form reports only the missing fields', async (t) => {
  const { validateDeliveryDetails, vite } = await load();
  t.after(() => vite.close());
  const errors = validateDeliveryDetails({ ...valid, fullName: '', address: '' });
  assert.deepEqual(Object.keys(errors), ['fullName', 'address']);
  assert.equal(errors.fullName, 'Full name is required.');
  assert.equal(errors.address, 'Address is required.');
});

test('checkout validation: invalid phone reports the valid-phone message', async (t) => {
  const { validateDeliveryDetails, vite } = await load();
  t.after(() => vite.close());
  for (const bad of ['123', '0101234567', '02012345678', 'abcdefghij', '1012345678']) {
    const errors = validateDeliveryDetails({ ...valid, phone: bad });
    assert.equal(errors.phone, 'Please enter a valid phone number.', `phone ${bad}`);
  }
  // Required message takes precedence when the field is empty.
  assert.equal(validateDeliveryDetails({ ...valid, phone: '' }).phone, 'Phone number is required.');
});

test('checkout validation: accepted Egyptian mobile formats pass', async (t) => {
  const { validateDeliveryDetails, normalizePhone, vite } = await load();
  t.after(() => vite.close());
  for (const good of ['01012345678', '01112345678', '01212345678', '01512345678', '+20 101 234 5678', '201012345678']) {
    assert.equal(validateDeliveryDetails({ ...valid, phone: good }).phone, undefined, good);
  }
  assert.equal(normalizePhone('+20 101 234 5678'), '01012345678');
  assert.equal(normalizePhone('010-1234-5678'), '01012345678');
});

test('checkout validation: a fully valid delivery detail set passes', async (t) => {
  const { validateDeliveryDetails, isDeliveryComplete, vite } = await load();
  t.after(() => vite.close());
  assert.deepEqual(validateDeliveryDetails(valid), {});
  assert.equal(isDeliveryComplete(valid), true);
  assert.equal(isDeliveryComplete({ ...valid, city: 'X' }), false);
});

test('checkout validation: invalid email and short name/city/address are flagged', async (t) => {
  const { validateDeliveryDetails, vite } = await load();
  t.after(() => vite.close());
  assert.equal(validateDeliveryDetails({ ...valid, email: 'nope' }).email, 'Please enter a valid email address.');
  assert.equal(validateDeliveryDetails({ ...valid, fullName: 'ab' }).fullName, 'Full name is required.');
  assert.equal(validateDeliveryDetails({ ...valid, city: 'X' }).city, 'City is required.');
  assert.equal(validateDeliveryDetails({ ...valid, address: 'short' }).address, 'Address is required.');
  assert.equal(validateDeliveryDetails({ ...valid, governorate: 'Mars' }).governorate, 'Select your governorate.');
});
