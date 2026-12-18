/**
 * Text overflow integrity
 *
 * On a phone the member roster ran off the right of the screen: each card set
 * a member's email beside the edit and delete buttons, the email could not
 * wrap, and the column holding it could not shrink, so the address kept its
 * full width, pushed the buttons out of the card and widened the whole page
 * (the fixed bottom bar with it). Two things have to be true for a long value
 * to stay in its box, and this walks the source for both.
 *
 * 1. A `truncate` only clips if its box is allowed to be narrower than its
 *    text. A flex item is not, by default: `min-width: auto` holds it at its
 *    longest unbreakable run. So every ancestor of a `truncate` that is an
 *    item of a row flex needs `min-w-0` (or an overflow, or a width of its
 *    own), all the way up — one missing link and the text is never clipped.
 *
 * 2. An email address, a URL, an IP address, a serial number, an asset tag, a
 *    file name and a document's name (usually its file's) have no break
 *    opportunities; a street address has few, and one long token in it is
 *    enough. Rendered as plain text one overflows whatever holds it
 *    once it is longer than that box, so it needs
 *    `break-all` / `break-words` / `truncate` on itself or a near ancestor.
 *    Table cells are left to the table-fit specs, which measure them.
 */

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tseslint from 'typescript-eslint';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)));

const collectSourceFiles = (dir: string): string[] => {
  const found: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'e2e' && entry.name !== 'test') found.push(...collectSourceFiles(full));
    } else if (/\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name)) {
      found.push(full);
    }
  }
  return found;
};

/**
 * Parsed with the linter's parser, not `typescript`: from this workspace that
 * name resolves to the native TypeScript 7 compiler, which has no JS parser
 * API (see "Two TypeScript installs" in CLAUDE.md).
 */
interface AstNode {
  type: string;
  parent?: AstNode;
  loc: { start: { line: number } };
  [key: string]: unknown;
}

const isNode = (value: unknown): value is AstNode =>
  typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string';

const childrenOf = (node: AstNode): AstNode[] =>
  Object.entries(node)
    .filter(([key]) => key !== 'parent')
    .flatMap(([, value]): unknown[] => (Array.isArray(value) ? value : [value]))
    .filter(isNode);

/**
 * typescript-eslint publishes its parser under a deliberately minimal type:
 * one argument, an `unknown` tree. The parser itself takes options, and needs
 * them here, since without `jsx` it reads a `.tsx` source as plain TypeScript.
 */
interface JsxParser {
  parseForESLint(
    text: string,
    options: { ecmaFeatures: { jsx: boolean }; loc: boolean; range: boolean }
  ): {
    ast: unknown;
  };
}

const jsxParser: JsxParser = tseslint.parser;

const parse = (file: string): AstNode => {
  const root = jsxParser.parseForESLint(fs.readFileSync(file, 'utf8'), {
    ecmaFeatures: { jsx: true },
    loc: true,
    range: true,
  }).ast;
  if (!isNode(root)) throw new Error(`${file} did not parse to a syntax tree`);
  const link = (node: AstNode) => {
    for (const child of childrenOf(node)) {
      child.parent = node;
      link(child);
    }
  };
  link(root);
  return root;
};

const FUNCTION = /^(ArrowFunctionExpression|FunctionExpression|FunctionDeclaration)$/;

const tagOf = (element: AstNode): string => {
  const name = (element.openingElement as AstNode).name as AstNode;
  return typeof name.name === 'string' ? name.name : 'Member.Expression';
};

/** Every class named anywhere in the element's `className`, or null when it has none. */
const classesOf = (element: AstNode): string[] | null => {
  let found: string[] | null = null;
  for (const attribute of (element.openingElement as AstNode).attributes as AstNode[]) {
    if (attribute.type !== 'JSXAttribute' || (attribute.name as AstNode).name !== 'className' || !attribute.value) {
      continue;
    }
    const classes: string[] = [];
    const visit = (part: AstNode) => {
      const text =
        part.type === 'Literal' && typeof part.value === 'string'
          ? part.value
          : part.type === 'TemplateElement'
            ? (part.value as { cooked: string }).cooked
            : '';
      classes.push(...text.split(/\s+/).filter(Boolean));
      childrenOf(part).forEach(visit);
    };
    visit(attribute.value as AstNode);
    found = classes;
  }
  return found;
};

const has = (classes: string[], pattern: RegExp) => classes.some((name) => pattern.test(name));

/** The box may be narrower than its text: it clips, scrolls, or drops the content minimum. */
const MAY_SHRINK = /^(min-w-0|truncate|line-clamp-\d+|overflow-(x-)?(hidden|auto|clip|scroll)|hscroll|tab-scroll)$/;
/** The box has a width of its own, so its content does not set it. */
const OWN_WIDTH = /^(w|max-w|basis|size)-(\d|\[|px|full|xs|sm|md|lg|xl|\dxl)/;
/** The text may break mid-word, or is clipped. */
const MAY_BREAK =
  /^(break-all|break-words|wrap-anywhere|wrap-break-word|truncate|line-clamp-\d+|overflow-(x-)?(hidden|auto))$/;

const isRowFlex = (classes: string[]) =>
  (has(classes, /^(flex|inline-flex)$/) && !has(classes, /^flex-col$/)) ||
  (has(classes, /^grid$/) && !has(classes, /^grid-cols-/));

const sourceOf = (node: AstNode): string => {
  if (node.type === 'Identifier') return String(node.name);
  if (node.type === 'MemberExpression')
    return `${sourceOf(node.object as AstNode)}.${sourceOf(node.property as AstNode)}`;
  return '';
};

const UNBREAKABLE_NAME =
  /^(email|\w+_email|\w+Email|serial|serial_number|serialNumber|\w+_serial_number|\w+SerialNumber|filename|fileName|file_name|\w+_filename|\w+_file_name|\w+FileName|asset_tag|assetTag|\w+_asset_tag|\w+AssetTag|(doc|document|attachment)_(name|title)|(doc|document|attachment)(Name|Title)|url|\w+_url|\w+Url|\w+URL|website|address|\w+_address|\w+Address)$/;

/** `doc.name`, `document.title`, `file.name`: a document or upload is named by whoever uploaded it, often after its file. */
const DOCUMENT_OBJECT = /(^|\.)(doc|document|attachment|file|\w+Doc|\w+Document|\w+Attachment|\w+File)$/;
const DOCUMENT_PROPERTY = /^(name|title)$/;

/**
 * A value with no break opportunities: an email address (`member.email`,
 * `item.primary_email`, a bare `email`), a serial number, an asset tag, a file
 * name or a document's name. Not
 * `errors.email`, which is a message, and the value is found through the
 * fallbacks it is usually written with (`item.serial_number || '—'`).
 */
const isUnbreakableValue = (expression: AstNode): boolean => {
  if (expression.type === 'LogicalExpression') {
    // `value && <p>…</p>` renders the right side only; the left is its guard.
    const rendersLeft = expression.operator !== '&&';
    return (
      (rendersLeft && isUnbreakableValue(expression.left as AstNode)) || isUnbreakableValue(expression.right as AstNode)
    );
  }
  if (expression.type === 'TemplateLiteral') {
    return (expression.expressions as AstNode[]).some(isUnbreakableValue);
  }
  if (expression.type === 'ConditionalExpression') {
    return isUnbreakableValue(expression.consequent as AstNode) || isUnbreakableValue(expression.alternate as AstNode);
  }
  if (expression.type === 'Identifier') return UNBREAKABLE_NAME.test(String(expression.name));
  if (expression.type !== 'MemberExpression' || expression.computed) return false;
  const object = sourceOf(expression.object as AstNode);
  const property = sourceOf(expression.property as AstNode);
  if (/^errors?\b/i.test(object)) return false;
  if (DOCUMENT_PROPERTY.test(property) && DOCUMENT_OBJECT.test(object)) return true;
  return UNBREAKABLE_NAME.test(property);
};

const scan = (file: string): { truncate: string[]; unbreakable: string[] } => {
  const where = (node: AstNode) => `${path.relative(SRC, file)}:${node.loc.start.line}`;
  const truncate = new Set<string>();
  const unbreakable: string[] = [];

  const checkTruncate = (element: AstNode) => {
    const own = classesOf(element) ?? [];
    if (!has(own, /^truncate$/) || has(own, OWN_WIDTH)) return;
    let child = element;
    for (let parent = element.parent; parent && !FUNCTION.test(parent.type); parent = parent.parent) {
      if (parent.type !== 'JSXElement') continue;
      const parentClasses = classesOf(parent);
      // A component that takes no className draws nothing this can read.
      if (parentClasses === null && /^[A-Z]/.test(tagOf(parent))) continue;
      const childClasses = classesOf(child) ?? [];
      if (
        child !== element &&
        isRowFlex(parentClasses ?? []) &&
        !has(childClasses, MAY_SHRINK) &&
        !has(childClasses, OWN_WIDTH)
      ) {
        truncate.add(where(child));
      }
      child = parent;
    }
  };

  const checkUnbreakable = (container: AstNode) => {
    if (container.parent?.type !== 'JSXElement' || !isUnbreakableValue(container.expression as AstNode)) return;
    let depth = 0;
    for (
      let parent: AstNode | undefined = container.parent;
      parent && !FUNCTION.test(parent.type);
      parent = parent.parent
    ) {
      if (parent.type !== 'JSXElement') continue;
      if (/^(td|th|option)$/.test(tagOf(parent))) return;
      if (has(classesOf(parent) ?? [], MAY_BREAK)) return;
      depth += 1;
      if (depth === 4) break;
    }
    unbreakable.push(where(container));
  };

  const visit = (node: AstNode) => {
    if (node.type === 'JSXElement') checkTruncate(node);
    if (node.type === 'JSXExpressionContainer') checkUnbreakable(node);
    childrenOf(node).forEach(visit);
  };
  visit(parse(file));
  return { truncate: [...truncate], unbreakable };
};

describe('text overflow integrity', () => {
  const results = collectSourceFiles(SRC).map(scan);

  it('finds source files to check', () => {
    expect(results.length).toBeGreaterThan(500);
  });

  it('lets every flex item above a `truncate` shrink (add `min-w-0`)', () => {
    expect(results.flatMap((result) => result.truncate)).toEqual([]);
  });

  it('lets an email, URL, address, serial number, asset tag, file name or document name wrap or clip (add `break-all` or `truncate`)', () => {
    expect(results.flatMap((result) => result.unbreakable)).toEqual([]);
  });
});
