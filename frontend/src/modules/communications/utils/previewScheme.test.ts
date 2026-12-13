import { afterEach, describe, expect, it } from 'vitest';
import { appScheme, hasDarkRendering, withPreviewScheme } from './previewScheme';

const DOC =
  '<style>.a{color:#000}</style><style data-inline="false">\n@media (prefers-color-scheme: dark) {\nbody { background-color: #121417 !important; }\n}\n</style>';

describe('withPreviewScheme', () => {
  it('switches the dark block off for a light preview, whatever the device says', () => {
    const out = withPreviewScheme(DOC, 'light');
    expect(out).toContain('@media not all {');
    expect(out).not.toContain('prefers-color-scheme');
  });

  it('switches the dark block on for a dark preview, whatever the device says', () => {
    const out = withPreviewScheme(DOC, 'dark');
    expect(out).toContain('@media all {');
    expect(out).not.toContain('prefers-color-scheme');
  });

  it('leaves a document without a dark block untouched', () => {
    const plain = '<style>.a{color:#000}</style>';
    expect(withPreviewScheme(plain, 'dark')).toBe(plain);
    expect(hasDarkRendering(plain)).toBe(false);
    expect(hasDarkRendering(DOC)).toBe(true);
  });
});

describe('appScheme', () => {
  afterEach(() => document.documentElement.classList.remove('dark'));

  it('follows the theme class the app puts on the root', () => {
    expect(appScheme()).toBe('light');
    document.documentElement.classList.add('dark');
    expect(appScheme()).toBe('dark');
  });
});
