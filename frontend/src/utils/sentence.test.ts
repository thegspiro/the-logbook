import { describe, it, expect } from 'vitest';
import { asSentence } from './sentence';

describe('asSentence', () => {
  it('adds a full stop to a bare phrase', () => {
    expect(asSentence('Cannot update a voided test')).toBe('Cannot update a voided test.');
  });

  it('keeps the punctuation a sentence already ends with', () => {
    expect(asSentence('Done.')).toBe('Done.');
    expect(asSentence('Really?')).toBe('Really?');
    expect(asSentence('Stop!')).toBe('Stop!');
    expect(asSentence('He said "go."')).toBe('He said "go."');
  });

  it('trims, and leaves empty text empty', () => {
    expect(asSentence('  spaced  ')).toBe('spaced.');
    expect(asSentence('   ')).toBe('');
  });
});
