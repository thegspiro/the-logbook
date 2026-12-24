import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const stylesheet = readFileSync(resolve(process.cwd(), 'src/styles/index.css'), 'utf8');

describe('theme colours in index.css', () => {
  // A var() with no definition and no fallback drops its whole declaration, so
  // the cue it was to paint is never drawn and nothing reports it.
  it('are all defined', () => {
    const used = new Set(Array.from(stylesheet.matchAll(/var\((--color-theme-[\w-]+)\)/g), (match) => match[1] ?? ''));
    const undefinedNames = [...used].filter((name) => !new RegExp(`^\\s*${name}:`, 'm').test(stylesheet));
    expect(used.size).toBeGreaterThan(0);
    expect(undefinedNames).toEqual([]);
  });
});

describe('the phone navigation drawer', () => {
  // The header is 3rem on a phone held sideways, so a fixed 4rem left a gap.
  it('starts where the header ends', () => {
    const drawer = /@utility mobile-navigation-drawer \{[\s\S]*?\n\}/.exec(stylesheet)?.[0] ?? '';
    expect(drawer).toMatch(/top: calc\(var\(--mobile-header-height\) \+ env\(safe-area-inset-top\)\)/);
  });
});
