import { describe, it, expect } from 'vitest';
import { sanitizeForCode128 } from './labelPresets';

describe('sanitizeForCode128', () => {
  it('keeps a value every character of which fits the barcode', () => {
    expect(sanitizeForCode128('INV-001')).toBe('INV-001');
  });

  it('gives no barcode, rather than a shortened one, when a character does not fit', () => {
    // "É-12" cut to "-12" would scan as a different record's code.
    expect(sanitizeForCode128('É-12')).toBe('');
  });
});
