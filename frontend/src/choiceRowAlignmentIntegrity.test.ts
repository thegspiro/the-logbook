/**
 * Choice-row alignment integrity
 *
 * `mobile-touch-target` and `touch-target-phone` set `justify-content: center`,
 * which is right for an icon button and wrong for a <label> holding a checkbox
 * or radio beside its text. A full-width row then centres its box and text
 * together, so stacked options of different lengths each start at a different
 * place: the RSVP dialog's Going, Not Going and Maybe formed a ragged column on
 * a phone. Rows sized to their content look fine until one is given a width.
 *
 * Such a label adds `justify-start`, or uses `mobile-touch-row`. A label holding
 * only a box, as in a table's select column, is meant to be centred.
 */

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tseslint from 'typescript-eslint';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)));

const CENTRING = /^(?:[\w-]+:)*(?:mobile-touch-target|touch-target-phone)$/;
const LEFT_ALIGNED = /^justify-(?:start|between)$/;

interface AstNode {
  type: string;
  loc: { start: { line: number } };
  [key: string]: unknown;
}

/** typescript-eslint types its parser without the options argument it accepts. */
interface JsxParser {
  parseForESLint(text: string, options: { ecmaFeatures: { jsx: boolean }; loc: boolean }): { ast: unknown };
}

const jsxParser: JsxParser = tseslint.parser;

const isNode = (value: unknown): value is AstNode =>
  typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string';

const childrenOf = (node: AstNode): AstNode[] =>
  Object.values(node)
    .flatMap((value): unknown[] => (Array.isArray(value) ? value : [value]))
    .filter(isNode);

const attributeOf = (element: AstNode, name: string): AstNode | undefined =>
  ((element.openingElement as AstNode).attributes as AstNode[]).find(
    (attribute) => attribute.type === 'JSXAttribute' && (attribute.name as AstNode).name === name
  );

const isElement = (node: AstNode, tag: string): boolean =>
  node.type === 'JSXElement' && ((node.openingElement as AstNode).name as AstNode).name === tag;

/** Every class in the element's `className`, including both arms of a condition in it. */
const classesOf = (element: AstNode): string[] => {
  const classes: string[] = [];
  const visit = (node: AstNode) => {
    if (node.type === 'Literal' && typeof node.value === 'string') classes.push(...node.value.split(/\s+/));
    if (node.type === 'TemplateElement') classes.push(...(node.value as { cooked: string }).cooked.split(/\s+/));
    childrenOf(node).forEach(visit);
  };
  const attribute = attributeOf(element, 'className');
  if (attribute) visit(attribute);
  return classes;
};

const isChoice = (node: AstNode): boolean => {
  if (!isElement(node, 'input')) return false;
  const type = attributeOf(node, 'type');
  // Searched, not compared: a question's box is `type={multiple ? 'checkbox' : 'radio'}`.
  const names = (part: AstNode): boolean =>
    (part.type === 'Literal' && (part.value === 'checkbox' || part.value === 'radio')) || childrenOf(part).some(names);
  return type !== undefined && names(type);
};

const holdsChoice = (node: AstNode): boolean => isChoice(node) || childrenOf(node).some(holdsChoice);

/** Text drawn inside the element: words, or a `{value}` that is not only spacing or a comment. */
const holdsText = (element: AstNode): boolean =>
  (element.children as AstNode[]).some((child) => {
    if (child.type === 'JSXText') return String(child.value).trim() !== '';
    if (child.type === 'JSXExpressionContainer') {
      const expression = child.expression as AstNode;
      if (expression.type === 'JSXEmptyExpression') return false;
      return !(expression.type === 'Literal' && String(expression.value).trim() === '');
    }
    if (child.type !== 'JSXElement' && child.type !== 'JSXFragment') return false;
    if (child.type === 'JSXElement' && classesOf(child).includes('sr-only')) return false;
    return holdsText(child);
  });

/** Lines of the labels in `source` that centre a box together with its text. */
const centredChoiceRows = (source: string): number[] => {
  const root = jsxParser.parseForESLint(source, { ecmaFeatures: { jsx: true }, loc: true }).ast;
  if (!isNode(root)) throw new Error('source did not parse to a syntax tree');
  const lines: number[] = [];
  const visit = (node: AstNode) => {
    if (isElement(node, 'label')) {
      const classes = classesOf(node);
      const centred = classes.some((c) => CENTRING.test(c)) && !classes.some((c) => LEFT_ALIGNED.test(c));
      if (centred && holdsChoice(node) && holdsText(node)) lines.push(node.loc.start.line);
    }
    childrenOf(node).forEach(visit);
  };
  visit(root);
  return lines;
};

const collectSourceFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'e2e' ? [] : collectSourceFiles(full);
    return /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) ? [full] : [];
  });

describe('choice-row alignment integrity', () => {
  // Parsing the matching pages took over 5s, the default limit, on a cold run.
  it('left-aligns every label that holds a checkbox or radio beside its text', { timeout: 30_000 }, () => {
    const offenders = collectSourceFiles(SRC).flatMap((file) => {
      const source = fs.readFileSync(file, 'utf8');
      // Parsing every page takes seconds; only a file with both can offend.
      if (!/touch-target/.test(source) || !/['"](?:checkbox|radio)['"]/.test(source)) return [];
      return centredChoiceRows(source).map((line) => `${path.relative(SRC, file)}:${line}`);
    });
    expect(
      offenders,
      'Add justify-start (or use mobile-touch-row): the touch-target utilities centre the box and its text, so stacked options do not line up'
    ).toEqual([]);
  });

  const row = (classes: string, content: string) => `const x = <label className=${classes}>${content}</label>;`;
  const BOX = '<input type="checkbox" />';

  it('detects a centred box-and-text row', () => {
    for (const bad of [
      row('"touch-target-phone flex items-center"', `${BOX}<span>{label}</span>`),
      row('"mobile-touch-target flex"', `${BOX} Show inactive`),
      row('"touch:mobile-touch-target flex"', '<input type="radio" /> {label}'),
      row('"mobile-touch-target flex"', "<input type={many ? 'checkbox' : 'radio'} /> {label}"),
      row('{`mobile-touch-target flex ${on ? "a" : "b"}`}', `${BOX}<span><b>Title</b></span>`),
    ]) {
      expect(centredChoiceRows(bad), bad).toEqual([1]);
    }
  });

  it('leaves left-aligned rows, box-only labels and other labels alone', () => {
    for (const ok of [
      row('"touch-target-phone flex justify-start"', `${BOX}<span>{label}</span>`),
      row('"mobile-touch-row"', `${BOX} Show inactive`),
      row('"touch-target-phone -m-3 p-3"', BOX),
      row('"touch-target-phone"', `${BOX}{' '}<span className="sr-only">Select</span>`),
      row('"mobile-touch-target"', '<input type="file" /> Upload'),
    ]) {
      expect(centredChoiceRows(ok), ok).toEqual([]);
    }
  });
});
