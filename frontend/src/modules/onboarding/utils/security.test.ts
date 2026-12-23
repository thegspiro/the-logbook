import { describe, it, expect } from 'vitest';
import { isValidPhone, isValidEmailSecure } from './security';

describe('onboarding security utils', () => {
  describe('isValidEmailSecure', () => {
    it.each(['chief@fallschurchfire.org', 'first.last@example.co.uk', "o'brien@example.com", 'tag+filter@example.com'])(
      'accepts %s',
      (email) => {
        expect(isValidEmailSecure(email)).toBe(true);
      }
    );

    it.each([
      ['no at sign', 'chief.example.com'],
      ['no domain', 'chief@'],
      ['no local part', '@example.com'],
      ['spaces', 'chief @example.com'],
      ['empty', ''],
    ])('rejects %s', (_label, email) => {
      expect(isValidEmailSecure(email)).toBe(false);
    });

    // Header injection: a newline in an address lets an attacker append their
    // own SMTP headers when the value reaches the mail layer.
    it.each([
      ['literal LF', 'chief@example.com\nBcc: evil@example.com'],
      ['literal CR', 'chief@example.com\rBcc: evil@example.com'],
    ])('rejects an address carrying a %s', (_label, email) => {
      expect(isValidEmailSecure(email)).toBe(false);
    });

    // `%` is a legal local-part character, so a percent-encoded newline passes
    // the format regex and is caught only by the explicit guard after it. If
    // the value is later decoded anywhere on its way to the mail layer, this is
    // the same header injection as a literal newline.
    it.each([
      ['encoded LF', 'chief%0a@example.com'],
      ['encoded CR', 'chief%0d@example.com'],
    ])('rejects an address carrying an %s', (_label, email) => {
      expect(isValidEmailSecure(email)).toBe(false);
    });

    it('rejects an encoded newline regardless of case', () => {
      expect(isValidEmailSecure('chief%0A@example.com')).toBe(false);
      expect(isValidEmailSecure('chief%0D@example.com')).toBe(false);
    });

    it('rejects an address longer than 254 characters', () => {
      const local = 'a'.repeat(250);
      expect(isValidEmailSecure(`${local}@example.com`)).toBe(false);
    });

    it('accepts an address at exactly the 254-character limit', () => {
      const domain = '@example.com';
      const email = 'a'.repeat(254 - domain.length) + domain;
      expect(email).toHaveLength(254);
      expect(isValidEmailSecure(email)).toBe(true);
    });
  });

  describe('isValidPhone', () => {
    it.each([
      '+1 703 555 0100',
      '+1 (703) 555-0100',
      '+1-703-555-0100',
      '1.703.555.0100',
      '(703) 555-0100',
      '703-555-0100',
      '7035550100',
      '+44 20 7946 0958',
    ])('accepts %s', (phone) => {
      expect(isValidPhone(phone)).toBe(true);
    });

    it.each([
      ['letters', '703-555-CALL'],
      ['empty', ''],
      ['too few digits', '555-01'],
      ['more digits than any number has', '1234567890123456'],
      ['a plus sign inside it', '703+555+0100'],
      ['only punctuation', '(---) --- ----'],
    ])('rejects a number with %s', (_label, phone) => {
      expect(isValidPhone(phone)).toBe(false);
    });
  });
});
