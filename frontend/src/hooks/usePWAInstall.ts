import { useState, useEffect } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** No iOS browser implements `beforeinstallprompt`, so the programmatic
 *  install path is permanently unavailable there. Add-to-Home-Screen still
 *  works, but only as a manual gesture the user has to be told about — hence
 *  the separate `needsManualInstall` signal below. */
function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  // iPadOS 13+ reports itself as a Mac; the touch-point check separates it
  // from a real desktop Safari, which never supports Add to Home Screen.
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

const OTHER_IOS_BROWSER = /CriOS|FxiOS|EdgiOS/;

/** Whether this iOS browser's Share sheet offers Add to Home Screen. Safari
 *  always has; other browsers can since iOS 16.4. A webview inside another app
 *  never can, and it is recognizable by claiming neither a browser name nor
 *  Safari's own `Version/` token — showing it instructions that don't apply is
 *  worse than showing nothing. */
function canAddToIOSHomeScreen(): boolean {
  if (!isIOS()) return false;
  const ua = navigator.userAgent;
  if (OTHER_IOS_BROWSER.test(ua)) {
    // An iPad asking for desktop sites gives a macOS version in place of its
    // own, so the system's age is unknown. Nearly all are past 16.4.
    if (/Macintosh/.test(ua)) return true;
    const [, major = '0', minor = '0'] = /OS (\d+)_(\d+)/.exec(ua) ?? [];
    return Number(major) > 16 || (Number(major) === 16 && Number(minor) >= 4);
  }
  return /Version\/.*Safari\//.test(ua) && !/OPiOS|Mercury/.test(ua);
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    // iOS predates the display-mode media query and exposes this instead.
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** Whether this is an iPhone or iPad browser tab whose missing push support
 *  would arrive with installation. iOS exposes push only to an app on the Home
 *  Screen, and only since 16.4: on an older version installing would not help,
 *  so nothing is promised there. Nor over plain HTTP, where an installed copy
 *  has no push either. */
export function pushNeedsHomeScreenInstall(): boolean {
  if (!window.isSecureContext || !canAddToIOSHomeScreen() || isStandalone()) return false;
  // canAddToIOSHomeScreen has already held the other browsers to 16.4, and the
  // `Version/` token some of them send is not the system's. Safari's is.
  if (OTHER_IOS_BROWSER.test(navigator.userAgent)) return true;
  const [, major = '0', minor = '0'] = /Version\/(\d+)(?:\.(\d+))?/.exec(navigator.userAgent) ?? [];
  return Number(major) > 16 || (Number(major) === 16 && Number(minor) >= 4);
}

export function usePWAInstall() {
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [needsManualInstall, setNeedsManualInstall] = useState(false);

  useEffect(() => {
    // Check if already installed
    if (isStandalone()) {
      setIsInstalled(true);
      return;
    }

    // iOS gets no `beforeinstallprompt`; surface manual instructions instead.
    if (canAddToIOSHomeScreen()) {
      setNeedsManualInstall(true);
    }

    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };

    window.addEventListener('beforeinstallprompt', handler);

    const installedHandler = () => {
      setIsInstalled(true);
      setInstallPrompt(null);
      setNeedsManualInstall(false);
    };
    window.addEventListener('appinstalled', installedHandler);

    return () => {
      window.removeEventListener('beforeinstallprompt', handler);
      window.removeEventListener('appinstalled', installedHandler);
    };
  }, []);

  const install = async () => {
    if (!installPrompt) return false;
    await installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setInstallPrompt(null);
    }
    return outcome === 'accepted';
  };

  return {
    canInstall: !!installPrompt && !isInstalled,
    /** True in iOS browsers, where install is possible but only via the Share
     *  sheet. Callers should render instructions rather than an install button. */
    needsManualInstall: needsManualInstall && !isInstalled,
    isInstalled,
    install,
  };
}
