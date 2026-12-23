/**
 * Input rules for the organization profile, shared by every screen that edits
 * it: Organization settings (Profile, Contact, Addresses) and the department
 * contact card on the email Footers screen.
 *
 * The lengths are the database columns' (`Organization` in
 * backend/app/models/user.py). `OrganizationProfileUpdate` rejects anything
 * longer with a 422, and backend/tests/test_organization_profile_limits.py
 * holds the schema to the columns. Stopping the typing here is what turns that
 * refusal into something a person never meets: the settings screens save as
 * you type, so a value one character too long otherwise surfaces as a failed
 * autosave with nothing on the field to say which one.
 */

export const ORGANIZATION_PROFILE_MAX_LENGTH = {
  name: 255,
  shortName: 20,
  phone: 20,
  email: 255,
  website: 255,
  county: 100,
  addressLine: 255,
  city: 100,
  state: 50,
  zip: 20,
} as const;

// Deliberately loose: the point is to catch a typo like a missing "@", not to
// out-guess what a mail server will accept.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Why an organization email address cannot be saved, or `null` if it can.
 * A blank address is allowed: it clears the field.
 */
export function organizationEmailError(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || EMAIL_PATTERN.test(trimmed)) return null;
  return 'Enter an email address like office@example.org.';
}

// The backend's rule for every phone number (app/utils/phone_numbers.py):
// digits, spaces, dashes, dots and brackets, a leading "+", an extension.
const PHONE_EXTENSION = /\s*(?:ext\.?|x|#)\s*\d{1,6}\s*$/i;
const PHONE_BODY = /^\+?[\d\s\-.()]+$/;

/** Why the department's phone cannot be saved, or `null` if it can. */
export function organizationPhoneError(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const body = trimmed.replace(PHONE_EXTENSION, '');
  const digits = body.replace(/\D/g, '').length;
  if (PHONE_BODY.test(body) && digits >= 7 && digits <= 15) return null;
  return 'Enter a phone number, like 703-555-0101 or 703-555-0101 ext 4.';
}

const HOST_LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const HOST = new RegExp(`^(?:${HOST_LABEL}\\.)+(?=[a-z0-9-]*[a-z])${HOST_LABEL}$`, 'i');

/**
 * Why the department's website cannot be saved, or `null` if it can. The server
 * adds https:// to an address typed without it, and checks an accented name in
 * its ASCII form as URL does here (app/utils/website_address.py).
 */
export function organizationWebsiteError(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const message = 'Enter a website address, like www.department.org.';
  if (/\s/.test(trimmed)) return message;
  try {
    const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    return HOST.test(url.hostname) ? null : message;
  } catch {
    return message;
  }
}
