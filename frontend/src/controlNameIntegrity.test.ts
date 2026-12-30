/**
 * Every control has a name, and every row that opens on a click opens from the
 * keyboard.
 *
 * The 2026-12-30 review against the Web Interface Guidelines and baseline-ui
 * found about 60 fields whose visible `<label>` was not tied to them (or that
 * had only a placeholder), icon buttons announced as "button", and list rows
 * whose only way in was `<tr onClick>`, which has no tab stop. The browser
 * accessibility sweep measures each route as it first loads, so all of them sat
 * in the places it does not reach: an edit form, a dialog, an expanded row.
 *
 * This reads the source instead. It checks what the source can settle:
 *   - an input, select or textarea has an aria-label, an aria-labelledby, a
 *     wrapping <label>, or an id that some label in the file points at;
 *   - a button or link holding only an icon has an aria-label (a `title` is not
 *     enough: it never appears on a touch screen);
 *   - a `<tr>` or `<li>` with an onClick holds a button or a link.
 * A control given its id or its props by the caller is taken on trust.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)));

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

/** No JSDoc and no parent links: neither is read here, and both cost time. */
const PARSE: ts.CreateSourceFileOptions = {
  languageVersion: ts.ScriptTarget.Latest,
  jsDocParsingMode: ts.JSDocParsingMode.ParseNone,
};

/** The only elements any rule below is about. */
const CHECKED = /^(input|select|textarea|button|a|Link|NavLink|tr|li)$/;

type Opening = ts.JsxOpeningElement | ts.JsxSelfClosingElement;
interface Props {
  values: Map<string, string>;
  spread: boolean;
}

const review = (source: string): string[] => {
  const file = ts.createSourceFile('x.tsx', source, PARSE, false, ts.ScriptKind.TSX);
  const text = (node: ts.Node) => node.getText(file);
  const problems: string[] = [];

  const propsOf = (el: Opening): Props => {
    const values = new Map<string, string>();
    let spread = false;
    for (const attr of el.attributes.properties) {
      if (ts.isJsxSpreadAttribute(attr)) spread = true;
      else if (!attr.initializer) values.set(text(attr.name), 'true');
      else if (ts.isStringLiteral(attr.initializer)) values.set(text(attr.name), attr.initializer.text);
      else values.set(text(attr.name), text(attr.initializer).slice(1, -1).trim());
    }
    return { values, spread };
  };

  const icons = new Set<string>();
  const labelTargets: string[] = [];
  const gather = (node: ts.Node) => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      node.moduleSpecifier.text === 'lucide-react' &&
      node.importClause?.namedBindings &&
      ts.isNamedImports(node.importClause.namedBindings)
    ) {
      node.importClause.namedBindings.elements.forEach((el) => icons.add(el.name.text));
    }
    if (ts.isJsxAttribute(node) && /For$/.test(text(node.name)) && node.initializer) {
      labelTargets.push(
        ts.isStringLiteral(node.initializer) ? node.initializer.text : text(node.initializer).slice(1, -1).trim()
      );
    }
    ts.forEachChild(node, gather);
  };
  gather(file);

  /** Only icons, or nothing: true when no text can come out of this child. */
  const iconOnly = (node: ts.Node): boolean => {
    if (ts.isJsxText(node)) return !/[\p{L}\p{N}]/u.test(node.text);
    if (ts.isJsxSelfClosingElement(node)) return icons.has(text(node.tagName));
    if (ts.isJsxElement(node)) return node.children.every(iconOnly);
    if (ts.isJsxFragment(node)) return node.children.every(iconOnly);
    if (ts.isJsxExpression(node)) return !node.expression || iconOnly(node.expression);
    if (ts.isParenthesizedExpression(node)) return iconOnly(node.expression);
    if (ts.isConditionalExpression(node)) return iconOnly(node.whenTrue) && iconOnly(node.whenFalse);
    return false;
  };

  const holdsControl = (node: ts.Node): boolean => {
    let found = false;
    const look = (child: ts.Node) => {
      if (
        (ts.isJsxOpeningElement(child) || ts.isJsxSelfClosingElement(child)) &&
        /^(button|a|input|Link|NavLink|[A-Z]\w*(Link|Button|Actions))$/.test(text(child.tagName))
      ) {
        found = true;
      }
      if (!found) ts.forEachChild(child, look);
    };
    ts.forEachChild(node, look);
    return found;
  };

  /** A row that acts on a click and takes no key itself. Shielding its children from the row is not acting. */
  const opensOnClick = (values: Map<string, string>): boolean => {
    const onClick = values.get('onClick');
    return onClick !== undefined && !values.has('onKeyDown') && !/stopPropagation\(\)$/.test(onClick);
  };

  const check = (node: ts.JsxElement | ts.JsxSelfClosingElement, el: Opening, tag: string, insideLabel: boolean) => {
    const { values, spread } = propsOf(el);
    const named = values.has('aria-label') || values.has('aria-labelledby') || spread;
    const report = (what: string) => {
      problems.push(`${file.getLineAndCharacterOfPosition(el.getStart(file)).line + 1}: ${what}`);
    };

    if (/^(input|select|textarea)$/.test(tag) && !named) {
      const id = values.get('id');
      const labelled =
        insideLabel ||
        /^(hidden|submit|button)$/.test(values.get('type') ?? '') ||
        values.get('className') === 'hidden' ||
        (id !== undefined &&
          // An id that is a prop is labelled by whoever passes it.
          (/^(id|inputId)$/.test(id) || labelTargets.some((target) => target === id || target.includes(id))));
      if (!labelled) report(`<${tag}> has no label`);
    }
    if (
      /^(button|a|Link|NavLink)$/.test(tag) &&
      !named &&
      values.get('aria-hidden') !== 'true' &&
      ts.isJsxElement(node) &&
      node.children.every(iconOnly)
    ) {
      report(`<${tag}> holds only an icon and has no aria-label`);
    }
    if (/^(tr|li)$/.test(tag) && opensOnClick(values) && ts.isJsxElement(node) && !holdsControl(node)) {
      report(`<${tag} onClick> cannot be opened from the keyboard`);
    }
  };

  const visit = (node: ts.Node, insideLabel: boolean) => {
    let within = insideLabel;
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const el = ts.isJsxElement(node) ? node.openingElement : node;
      const tag = text(el.tagName);
      if (CHECKED.test(tag)) check(node, el, tag, insideLabel);
      within ||= tag === 'label';
    }
    ts.forEachChild(node, (child) => visit(child, within));
  };
  visit(file, false);
  return problems;
};

describe('control names and keyboard access', () => {
  it('has components to read', () => {
    expect(FILES.length).toBeGreaterThan(1000);
  });

  it.each(BATCHES.map((files, i) => [i + 1, files] as const))(
    'finds nothing unnamed or mouse-only in batch %i of the source',
    (_, files) => {
      const problems = files.flatMap((full) =>
        review(fs.readFileSync(full, 'utf8')).map((problem) => `${path.relative(SRC, full)}:${problem}`)
      );
      expect(problems).toEqual([]);
    },
    30_000
  );

  it('reports each kind of problem it looks for', () => {
    const icon = "import { X } from 'lucide-react';\n";
    expect(review('const a = <div><label>Name</label><input type="text" /></div>;')).toHaveLength(1);
    expect(review(`${icon}const a = <button onClick={go}><X /></button>;`)).toHaveLength(1);
    expect(review(`${icon}const a = <button title="Close"><X /></button>;`)).toHaveLength(1);
    expect(review('const a = <tr onClick={open}><td>Row</td></tr>;')).toHaveLength(1);
  });

  it('accepts the ways a control may be named', () => {
    const icon = "import { X } from 'lucide-react';\n";
    expect(review('const a = <div><label htmlFor="n">Name</label><input id="n" /></div>;')).toEqual([]);
    expect(review('const a = <label>Name <input /></label>;')).toEqual([]);
    expect(review('const a = <input aria-label="Name" />;')).toEqual([]);
    expect(review(`${icon}const a = <button aria-label="Close"><X /></button>;`)).toEqual([]);
    expect(review(`${icon}const a = <button><X /> Close</button>;`)).toEqual([]);
    expect(review('const a = <tr onClick={open}><td><Link to="/x">Row</Link></td></tr>;')).toEqual([]);
  });
});
