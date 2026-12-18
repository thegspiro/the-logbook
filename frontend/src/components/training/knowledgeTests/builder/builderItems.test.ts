import { expect, it, vi } from 'vitest';
import { entryId } from './builderItems';

it('creates IDs when randomUUID is unavailable in an insecure context', () => {
  vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
  try {
    expect(entryId('blank')).toMatch(/^blank_[a-f0-9]{8}$/);
  } finally {
    vi.unstubAllGlobals();
  }
});
