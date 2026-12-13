export type PreviewScheme = 'light' | 'dark';

/**
 * The query the built-in email stylesheet's dark block is written under
 * (``DARK_CSS`` in backend/app/services/email_theme.py).
 */
const DARK_MEDIA_QUERY = /@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi;

/**
 * Pin the preview to one colour scheme.
 *
 * Inside the iframe, `prefers-color-scheme` answers with the device's setting,
 * not the theme picked in the app, so an admin working in Light on a phone or
 * laptop set to dark saw every email in its dark rendering and had no way to
 * see the light one. Rewriting the media query is what makes the choice
 * certain: `not all` never matches and `all` always does, whatever the device
 * says.
 */
export function withPreviewScheme(html: string, scheme: PreviewScheme): string {
  return html.replace(DARK_MEDIA_QUERY, scheme === 'dark' ? '@media all' : '@media not all');
}

/** Whether the document carries a dark rendering at all. A department's own stylesheet does not. */
export function hasDarkRendering(html: string): boolean {
  return new RegExp(DARK_MEDIA_QUERY.source, 'i').test(html);
}

/**
 * The app's theme as the document shows it. Read from the root's `dark` class,
 * which ThemeContext sets for Dark and High contrast and clears for Light,
 * rather than from the context, so the preview renders outside a provider too.
 */
export function appScheme(): PreviewScheme {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}
