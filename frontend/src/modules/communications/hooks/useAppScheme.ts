import { useEffect, useState } from 'react';
import { appScheme, type PreviewScheme } from '../utils/previewScheme';

/**
 * The app's light or dark theme, kept current as the member changes it.
 *
 * Watches the root's `class` attribute, which ThemeContext rewrites on every
 * theme change, rather than reading the context: the email preview is
 * rendered outside a ThemeProvider in its tests, and the class is the one
 * value both the app and those tests agree on. The navigation's theme menu
 * can change it while the editor stays open, so reading it once on mount
 * left a preview hidden behind the Edit tab on its old theme.
 */
export function useAppScheme(): PreviewScheme {
  const [scheme, setScheme] = useState<PreviewScheme>(appScheme);

  useEffect(() => {
    const observer = new MutationObserver(() => setScheme(appScheme()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  return scheme;
}
