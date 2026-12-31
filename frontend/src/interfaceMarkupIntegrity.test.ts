/**
 * Small markup rules the 2026-12-30 interface review settled, kept settled.
 *
 * None of these breaks a page, so nothing else reports a new one:
 *   - a column header says it heads a column (`scope`), so a screen reader
 *     reads the right header with each cell;
 *   - a hand-drawn `<svg>` is either named or hidden from screen readers;
 *   - page text and placeholders use one ellipsis character and curly
 *     quotation marks. A digit before a straight mark is inches (`4" x 6"`).
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)));

/** No JSDoc and no parent links: neither is read here, and both cost time. */
const PARSE: ts.CreateSourceFileOptions = {
  languageVersion: ts.ScriptTarget.Latest,
  jsDocParsingMode: ts.JSDocParsingMode.ParseNone,
};

const collect = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'e2e' || entry.name === 'test' ? [] : collect(full);
    return entry.name.endsWith('.tsx') && !/\.(test|spec)\.tsx$/.test(entry.name) ? [full] : [];
  });

/**
 * The components in batches, one test each. Parsing all of them takes a few
 * seconds, but several times that under coverage on a busy CI runner, where a
 * single test for the lot ran past its 30 seconds.
 */
const BATCH = 100;
const FILES = collect(SRC).sort();
const BATCHES = Array.from({ length: Math.ceil(FILES.length / BATCH) }, (_, i) =>
  FILES.slice(i * BATCH, (i + 1) * BATCH)
);

const review = (source: string): string[] => {
  const file = ts.createSourceFile('x.tsx', source, PARSE, false, ts.ScriptKind.TSX);
  const problems: string[] = [];
  const report = (node: ts.Node, what: string) => {
    problems.push(`${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}: ${what}`);
  };

  const checkText = (node: ts.Node, text: string) => {
    if (/[A-Za-z]\.\.\./.test(text)) report(node, 'three dots instead of an ellipsis');
    if (/(^|[^\d])"/.test(text.replace(/&quot;/g, '"'))) report(node, 'straight quotation mark');
  };

  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(file);
      const props = new Set(
        tag === 'th' || tag === 'svg'
          ? node.attributes.properties.filter(ts.isJsxAttribute).map((attribute) => attribute.name.getText(file))
          : []
      );
      const spread = node.attributes.properties.some(ts.isJsxSpreadAttribute);
      if (tag === 'th' && !props.has('scope') && !spread) report(node, '<th> has no scope');
      if (
        tag === 'svg' &&
        // One with a ref is a barcode: a library draws it, and its number is printed beside it.
        !['aria-hidden', 'aria-label', 'aria-labelledby', 'role', 'ref'].some((prop) => props.has(prop))
      ) {
        report(node, '<svg> is neither named nor hidden');
      }
    }
    if (ts.isJsxText(node)) checkText(node, node.getText(file));
    if (
      ts.isJsxAttribute(node) &&
      node.name.getText(file) === 'placeholder' &&
      node.initializer &&
      ts.isStringLiteral(node.initializer) &&
      // A sample of JSON or a web address is quoted as it must be typed.
      !/[{]|:\/\//.test(node.initializer.text)
    ) {
      checkText(node, node.initializer.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return problems;
};

describe('interface markup', () => {
  it('finds each kind of slip', () => {
    expect(review('<th className="p-2">Name</th>')).toEqual(['1: <th> has no scope']);
    expect(review('<svg viewBox="0 0 1 1" />')).toEqual(['1: <svg> is neither named nor hidden']);
    expect(review('<p>Loading...</p>')).toEqual(['1: three dots instead of an ellipsis']);
    expect(review('<input placeholder="Search..." />')).toEqual(['1: three dots instead of an ellipsis']);
    expect(review('<p>Press "Save"</p>')).toEqual(['1: straight quotation mark']);
    expect(review('<p>Press &quot;Save&quot;</p>')).toEqual(['1: straight quotation mark']);
  });

  it('accepts the settled forms, inches and samples', () => {
    expect(
      review(
        '<div><th scope="col">Name</th><svg aria-hidden="true" /><p>Loading… “Save” 4" x 6&quot;</p><input placeholder="https://..." /></div>'
      )
    ).toEqual([]);
  });

  it('has components to read', () => {
    expect(FILES.length).toBeGreaterThan(1000);
  });

  it.each(BATCHES.map((files, i) => [i + 1, files] as const))(
    'holds in batch %i of the components',
    (_, files) => {
      const problems = files.flatMap((full) => {
        const name = path.relative(SRC, full).split(path.sep).join('/');
        return review(fs.readFileSync(full, 'utf8')).map((problem) => `${name}:${problem}`);
      });
      expect(problems).toEqual([]);
    },
    30_000
  );
});
