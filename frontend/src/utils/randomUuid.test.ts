import { describe, expect, it } from 'vitest';
import { installRandomUuid } from './randomUuid';

describe('installRandomUuid', () => {
  it('supplies a version 4 UUID where the browser has none', () => {
    const insecure = { getRandomValues: crypto.getRandomValues.bind(crypto) } as Crypto;
    installRandomUuid(insecure);

    expect(insecure.randomUUID()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(insecure.randomUUID()).not.toBe(insecure.randomUUID());
  });

  it('leaves the browser’s own in place', () => {
    const own = () => '00000000-0000-4000-8000-000000000000' as const;
    const secure = { randomUUID: own } as unknown as Crypto;
    installRandomUuid(secure);

    expect(secure.randomUUID).toBe(own);
  });
});
