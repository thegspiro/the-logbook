/**
 * What the server accepts as a member's or emergency contact's phone number.
 *
 * Mirrors `backend/app/utils/phone_numbers.py`, which is the authority. The
 * CSV import checks a whole file before creating anyone, and without this a bad
 * number was only refused partway through the import, after other members had
 * been created. `memberPhone.test.ts` reads the Python file and fails if the
 * two rules stop matching. `\p{Nd}` is Python's `\d`, which takes the digits of
 * every script; JavaScript's takes ASCII only.
 */
export const PHONE_EXTENSION = /\s*(?:ext\.?|x|#)\s*\p{Nd}{1,6}\s*$/iu;
export const PHONE_BODY = /^\+?[\p{Nd}\s\-.()]+$/u;
export const PHONE_MIN_DIGITS = 7;
export const PHONE_MAX_DIGITS = 15;

export const isValidMemberPhone = (value: string): boolean => {
  const body = value.trim().replace(PHONE_EXTENSION, '');
  if (!PHONE_BODY.test(body)) return false;
  const digits = (body.match(/\p{Nd}/gu) ?? []).length;
  return digits >= PHONE_MIN_DIGITS && digits <= PHONE_MAX_DIGITS;
};
