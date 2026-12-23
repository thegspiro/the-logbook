/**
 * Security Utilities for Onboarding Module
 */

/**
 * Validate phone number format
 */
export const isValidPhone = (phone: string): boolean => {
  // Counted, not matched against one layout: the grouping differs by country
  // and by habit. No number in the world has more than 15 digits (E.164), and
  // 7 is a local number without its area code.
  if (!/^\s*\+?[0-9().\-\s]+$/.test(phone)) return false;
  const digits = phone.replace(/\D/g, '').length;
  return digits >= 7 && digits <= 15;
};

/**
 * Enhanced email validation
 */
export const isValidEmailSecure = (email: string): boolean => {
  // More comprehensive email validation
  const emailRegex =
    /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

  if (!emailRegex.test(email)) return false;

  // Prevent email header injection.
  //
  // The percent-encoded forms are matched case-insensitively on purpose:
  // RFC 3986 prefers UPPERCASE hex digits, so `%0A` is the canonical spelling
  // of an encoded newline and is what an attacker is most likely to send. A
  // case-sensitive check for `%0a` alone lets the canonical form straight
  // through, which is the opposite of the intent.
  if (/[\r\n]/.test(email) || /%0[ad]/i.test(email)) {
    return false;
  }

  // Check length
  if (email.length > 254) return false;

  return true;
};

// NOTE: A reversible XOR-based obfuscate()/deobfuscate() pair used to live here
// for stashing onboarding data in sessionStorage. It was unused (sensitive
// onboarding data is now POSTed straight to the server, never stored
// client-side) and gave a false sense of protection, so it was removed. Do not
// reintroduce client-side "encryption" of sensitive data — use the server.
