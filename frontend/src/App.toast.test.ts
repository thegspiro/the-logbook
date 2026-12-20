import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio, hexToRgb, relativeLuminance } from './utils/colorContrast';

const app = readFileSync(join(__dirname, 'App.tsx'), 'utf8');
const stylesheet = readFileSync(join(__dirname, 'styles/index.css'), 'utf8');

describe('global toast presentation', () => {
  it('clears the mobile header and stays within the viewport', () => {
    const mobileRule = /@media \(max-width: 767px\) \{([\s\S]*?)\n\}/.exec(
      stylesheet.slice(stylesheet.indexOf('.app-toaster'))
    )?.[1];

    // Below the fixed mobile header, whose height is a variable since it drops
    // to 3rem on a short landscape screen; on every other phone it is 4rem.
    expect(mobileRule).toMatch(
      /top:\s*calc\(var\(--mobile-header-height\) \+ env\(safe-area-inset-top\)\)\s*!important/
    );
    expect(stylesheet).toMatch(/:root \{\s*--mobile-header-height:\s*4rem;/);
    expect(mobileRule).toMatch(/right:\s*1rem\s*!important/);
    expect(mobileRule).toMatch(/left:\s*1rem\s*!important/);
    expect(mobileRule).toMatch(/\.app-toaster > div[\s\S]*max-width:\s*100%\s*!important/);
    expect(stylesheet).toMatch(/\.app-toast \{[\s\S]*?overflow-wrap:\s*anywhere/);
  });

  it('preserves the compact desktop offset and layers above application chrome', () => {
    const toasterRule = /\.app-toaster \{([\s\S]*?)\}/.exec(stylesheet)?.[1];

    expect(toasterRule).toMatch(/top:\s*calc\(0\.5rem \+ env\(safe-area-inset-top\)\)/);
    expect(toasterRule).toMatch(/z-index:\s*110\s*!important/);
  });

  it('uses an opaque modal surface and accessible dark-theme text contrast', () => {
    expect(stylesheet).toMatch(/\.app-toast \{[\s\S]*?background:\s*var\(--surface-modal\)\s*!important/);
    expect(stylesheet).toMatch(/\.app-toast \{[\s\S]*?color:\s*var\(--text-primary\)\s*!important/);
    expect(stylesheet).toMatch(/\.app-toast \{[\s\S]*?(border:[^;]+|box-shadow:[^;]+)/);

    // Dark theme: --text-primary #f8fafc on opaque --surface-modal #1e293b.
    const text = hexToRgb('#f8fafc');
    const surface = hexToRgb('#1e293b');
    expect(text).toBeDefined();
    expect(surface).toBeDefined();
    expect(
      contrastRatio(
        relativeLuminance(text?.r ?? 0, text?.g ?? 0, text?.b ?? 0),
        relativeLuminance(surface?.r ?? 0, surface?.g ?? 0, surface?.b ?? 0)
      )
    ).toBeGreaterThanOrEqual(4.5);
  });

  it('announces routine messages politely and errors assertively', () => {
    expect(app).toMatch(/ariaProps:\s*\{\s*role:\s*'status',\s*'aria-live':\s*'polite'/);
    expect(app).toMatch(/error:\s*\{[\s\S]*?ariaProps:\s*\{\s*role:\s*'alert',\s*'aria-live':\s*'assertive'/);
    expect(app).toMatch(/success:\s*\{\s*className:\s*'app-toast app-toast--success'/);
    expect(app).toMatch(/error:\s*\{\s*className:\s*'app-toast app-toast--error'/);
    expect(stylesheet).toContain('.app-toast--warning');
  });

  it('caps a notice at the screen and lets it scroll, so its close button stays reachable', () => {
    const toastRule = /\.app-toast \{([\s\S]*?)\n\}/.exec(stylesheet)?.[1] ?? '';
    expect(toastRule).toMatch(/max-height:\s*calc\(100dvh - 1rem - env\(safe-area-inset-top\)\)\s*!important/);
    expect(toastRule).toMatch(/overflow-y:\s*auto/);
    expect(toastRule).toMatch(/align-items:\s*safe center\s*!important/);
    expect(stylesheet).toMatch(
      /\.app-toast \{\s*max-height:\s*calc\(\s*100dvh - var\(--mobile-header-height\)[\s\S]*?var\(--bottom-nav-height, 0px\) - 1rem\s*\)\s*!important/
    );
  });

  it('keeps an error on screen until it is closed', () => {
    expect(app).toMatch(/error:\s*\{\s*className:\s*'app-toast app-toast--error',\s*duration:\s*Infinity,/);
    expect(app).toMatch(/\{\(t\) => <AppToast toast=\{t\} \/>\}/);
  });
});

/** Every source file under src/, tests and e2e specs aside. */
const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'e2e' || name === 'test' ? [] : sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });

/** The text of each `toast.error(...)` call, from its opening to its closing parenthesis. */
const errorToastCalls = (source: string): string[] => {
  const calls: string[] = [];
  for (const match of source.matchAll(/toast\.error\(/g)) {
    let depth = 1;
    let end = (match.index ?? 0) + match[0].length;
    while (depth > 0 && end < source.length) {
      const char = source[end] ?? '';
      if ('([{'.includes(char)) depth += 1;
      else if (')]}'.includes(char)) depth -= 1;
      end += 1;
    }
    calls.push(source.slice(match.index, end));
  }
  return calls;
};

describe('error notices', () => {
  // A per-call duration overrides the Toaster's Infinity, and the call sites
  // that set one were the long, multi-item errors — the ones a magnifier user
  // most needs to be able to finish reading.
  it('never set their own duration', () => {
    const offenders = sourceFiles(__dirname).flatMap((file) =>
      errorToastCalls(readFileSync(file, 'utf8'))
        .filter((call) => /\bduration\s*:/.test(call))
        .map((call) => `${relative(__dirname, file)}: ${call.replace(/\s+/g, ' ').slice(0, 120)}`)
    );
    expect(offenders).toEqual([]);
  });
});
