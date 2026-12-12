import { describe, it, expect } from 'vitest';
import { newSubmissionKey } from './submissionKey';

describe('newSubmissionKey', () => {
  it('is 32 lowercase hex characters, the shape the server accepts', () => {
    expect(newSubmissionKey()).toMatch(/^[0-9a-f]{32}$/);
  });

  it('differs between calls', () => {
    const keys = new Set(Array.from({ length: 50 }, () => newSubmissionKey()));
    expect(keys.size).toBe(50);
  });
});
