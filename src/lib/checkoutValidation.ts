import { EGYPTIAN_GOVERNORATES } from './format';

/**
 * Checkout delivery-detail validation, extracted as a pure function so the
 * exact same rules gate the submit button, the click-to-validate path and the
 * tests. The rules mirror the existing required fields — no new fields are
 * introduced — and the messages are the customer-facing inline copy shown
 * under each field when Checkout is clicked with missing or invalid input.
 */
export interface DeliveryDetails {
  fullName: string;
  phone: string;
  email: string;
  governorate: string;
  city: string;
  address: string;
}

/** Field names as used by the checkout form's `name` attributes. */
export type DeliveryField = keyof DeliveryDetails;

/** Ordered exactly as the fields appear in the form, so the first error is
 * always the first missing/invalid field in visual order. */
export const DELIVERY_FIELD_ORDER: DeliveryField[] = [
  'fullName',
  'phone',
  'email',
  'governorate',
  'city',
  'address',
];

/** Egyptian mobile numbers, matching the checkout form's existing rule. */
export const EGYPTIAN_MOBILE = /^01[0125]\d{8}$/;
export const EMAIL_PATTERN = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i;

export function normalizePhone(raw: string): string {
  return raw.replace(/[\s()-]/g, '').replace(/^(?:\+20|0020|20)(1\d{9})$/, '0$1');
}

export function validateDeliveryDetails(details: DeliveryDetails): Partial<Record<DeliveryField, string>> {
  const errors: Partial<Record<DeliveryField, string>> = {};
  const fullName = details.fullName.trim();
  const phone = normalizePhone(details.phone);
  const email = details.email.trim();
  const city = details.city.trim();
  const address = details.address.trim();

  if (fullName.length < 3) errors.fullName = 'Full name is required.';
  if (!phone) errors.phone = 'Phone number is required.';
  else if (!EGYPTIAN_MOBILE.test(phone)) errors.phone = 'Please enter a valid phone number.';
  if (!email) errors.email = 'Email address is required.';
  else if (!EMAIL_PATTERN.test(email)) errors.email = 'Please enter a valid email address.';
  if (!EGYPTIAN_GOVERNORATES.includes(details.governorate)) errors.governorate = 'Select your governorate.';
  if (city.length < 2) errors.city = 'City is required.';
  if (address.length < 10) errors.address = 'Address is required.';
  return errors;
}

/** True when every delivery detail passes validation. */
export function isDeliveryComplete(details: DeliveryDetails): boolean {
  return Object.keys(validateDeliveryDetails(details)).length === 0;
}
