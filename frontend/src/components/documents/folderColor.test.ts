import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { folderColorClass } from './folderColor';

const FALLBACK = folderColorClass('no-such-colour');

describe('folderColorClass', () => {
  it('gives the default folder colour a real class', () => {
    expect(folderColorClass('#3B82F6')).toBe('text-blue-700 dark:text-blue-400');
  });

  it('falls back for a colour it does not know', () => {
    expect(FALLBACK).toBe('text-amber-700 dark:text-amber-400');
    expect(folderColorClass(null)).toBe(FALLBACK);
    expect(folderColorClass('fixed inset-0')).toBe(FALLBACK);
  });

  it('maps every colour the server gives a built-in folder', () => {
    const backend = resolve(process.cwd(), '../backend/app');
    const source = ['models/document.py', 'services/documents_service.py']
      .map((file) => readFileSync(resolve(backend, file), 'utf8'))
      .join('\n');
    const colors = [...new Set(source.match(/text-[a-z]+-400/g) ?? [])];

    expect(colors.length).toBeGreaterThan(10);
    const unmapped = colors.filter((c) => c !== 'text-amber-400' && folderColorClass(c) === FALLBACK);
    expect(unmapped).toEqual([]);
  });
});
