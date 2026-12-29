/**
 * Fieldset legend integrity
 *
 * A browser centres a <fieldset>'s <legend> on the fieldset's top border. On an
 * outlined group that is the familiar notched border. On a group with a fill,
 * or one that is only a divider line, the title sits half inside the box and
 * half outside it: every question of a knowledge test did.
 *
 * Such a legend is `legend-inside`, or `sr-only` when it is not shown. An
 * outlined group with no fill may keep the notch.
 * `e2e/knowledge-test-question-box.spec.ts` measures the result in a browser.
 */

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)));

/** A fieldset's own props, then everything up to its legend's closing bracket. */
const FIELDSET_WITH_LEGEND =
  /<fieldset\b((?:(?!<fieldset\b|<\/fieldset>|<legend\b)[\s\S])*)<legend\b([\s\S]*?)<\/legend>/g;

/** A painted box, or a divider drawn along the top edge. */
const FILLED_OR_DIVIDED = /(?<![\w-])(?:card(?:-secondary|-hover)?|bg-[\w-]+|border-t)(?![\w-])/;

const PLACED = /(?<![\w-])(?:legend-inside|sr-only)(?![\w-])/;

const collectSourceFiles = (dir: string): string[] => {
  const found: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'e2e') found.push(...collectSourceFiles(full));
    } else if (/\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name)) {
      found.push(full);
    }
  }
  return found;
};

const straddlingLegends = (source: string): number[] => {
  const lines: number[] = [];
  for (const match of source.matchAll(FIELDSET_WITH_LEGEND)) {
    // The fieldset's className comes before the first `>` that ends a line or
    // opens a child; anything after it belongs to a child of the fieldset.
    const props = (match[1] ?? '').split(/>\s*(?:\n|$|<|\{)/)[0] ?? '';
    const className = /className=(?:"[^"]*"|\{[\s\S]*\})/.exec(props)?.[0] ?? '';
    if (FILLED_OR_DIVIDED.test(className) && !PLACED.test(match[2] ?? '')) {
      lines.push(source.slice(0, match.index).split('\n').length);
    }
  }
  return lines;
};

describe('fieldset legends', () => {
  it('recognizes the shapes it guards', () => {
    expect(straddlingLegends('<fieldset className="card p-4">\n<legend className="font-medium">A</legend>')).toEqual([
      1,
    ]);
    expect(straddlingLegends('<fieldset className="border-t pt-4">\n<legend>A</legend>')).toEqual([1]);
    expect(
      straddlingLegends("<fieldset className={x ? 'bg-theme-surface border' : undefined}>\n<legend>A</legend>")
    ).toEqual([1]);
    expect(straddlingLegends('<fieldset className="card p-4">\n<legend className="legend-inside">A</legend>')).toEqual(
      []
    );
    expect(straddlingLegends('<fieldset className="card p-4">\n<legend className="sr-only">A</legend>')).toEqual([]);
    expect(straddlingLegends('<fieldset className="rounded-lg border p-3">\n<legend>A</legend>')).toEqual([]);
  });

  it('sit inside every filled or divided group', () => {
    const offenders = collectSourceFiles(SRC).flatMap((file) =>
      straddlingLegends(fs.readFileSync(file, 'utf8')).map((line) => `${path.relative(SRC, file)}:${line}`)
    );
    expect(offenders).toEqual([]);
  });
});
