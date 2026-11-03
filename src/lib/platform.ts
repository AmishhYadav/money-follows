// Device and install-state detection.

const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';

export const isIOS =
  /iPhone|iPad|iPod/.test(ua) || (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isIPhone = /iPhone|iPod/.test(ua);
export const isMac = !isIOS && /Macintosh/.test(ua);
export const isSafari = /^((?!chrome|android|crios|fxios|edg).)*safari/i.test(ua);

export function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function supportsPush(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/** iPhones only get push once Money Follows is opened from the Home Screen. */
export function needsInstallForPush(): boolean {
  return isIOS && !isStandalone();
}

export function deviceLabel(): string {
  if (isIPhone) return 'iPhone';
  if (isIOS) return 'iPad';
  if (isMac) return 'Mac';
  if (/Android/.test(ua)) return 'Android';
  return 'Browser';
}

export const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
