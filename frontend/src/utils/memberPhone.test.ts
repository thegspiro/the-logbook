import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isValidMemberPhone, PHONE_BODY, PHONE_EXTENSION, PHONE_MAX_DIGITS, PHONE_MIN_DIGITS } from './memberPhone';

describe('isValidMemberPhone', () => {
  it.each([
    '(703) 555-0101',
    '+1 703 555 0101',
    '703.555.0101 ext 4',
    '555-0142 x12',
    '5550142 #7',
    '٥٥٥٢٢٢٠١٠٤ ext ٤',
    ' 703-555-0101 ',
  ])('accepts %s', (phone) => {
    expect(isValidMemberPhone(phone)).toBe(true);
  });

  it.each(['call me maybe', '555-01', '703+5550101', '1234567890123456', '703-555-0101 (cell)', 'ext 4', ''])(
    'refuses "%s"',
    (phone) => {
      expect(isValidMemberPhone(phone)).toBe(false);
    }
  );

  it('is the same rule the server applies', () => {
    const python = readFileSync(resolve(process.cwd(), '../backend/app/utils/phone_numbers.py'), 'utf8');
    const asPython = (rule: RegExp) => rule.source.replace(/\\p\{Nd\}/g, '\\d');
    expect(python).toContain(`re.compile(r"${asPython(PHONE_EXTENSION)}", re.IGNORECASE)`);
    expect(python).toContain(`re.compile(r"${asPython(PHONE_BODY)}")`);
    expect(python).toContain(`MIN_DIGITS = ${PHONE_MIN_DIGITS}\n`);
    expect(python).toContain(`MAX_DIGITS = ${PHONE_MAX_DIGITS}\n`);
  });
});
