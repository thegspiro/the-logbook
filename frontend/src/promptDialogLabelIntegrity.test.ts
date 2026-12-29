/**
 * PromptDialog label integrity
 *
 * `PromptDialog` adds "(optional)" beside the label of a field that is not
 * required. A caller that also types it renders "Note (optional) (optional)",
 * which three dialogs did.
 */

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)));

const sources = fs
  .readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.tsx') && !file.endsWith('.test.tsx'));

const promptDialogs = sources.flatMap((file) =>
  [...fs.readFileSync(path.join(SRC, file), 'utf8').matchAll(/<PromptDialog\b[\s\S]*?\/>/g)].map((match) => ({
    file,
    label: /\blabel=(\{[^}]*\}|"[^"]*")/.exec(match[0])?.[1] ?? '',
  }))
);

describe('PromptDialog labels', () => {
  it('finds the dialogs it checks', () => {
    expect(promptDialogs.filter(({ label }) => label !== '').length).toBeGreaterThan(5);
  });

  it('leaves "(optional)" to the dialog', () => {
    expect(promptDialogs.filter(({ label }) => /\(optional\)/i.test(label))).toEqual([]);
  });
});
