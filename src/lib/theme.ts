// Appearance: follow the system, or force light/dark. Keeps the iOS status bar
// colour in step with the page background.

export type ThemePref = 'system' | 'light' | 'dark';

const KEY = 'mf:theme';
const BG = { light: '#f2f2f7', dark: '#000000' };

export function getTheme(): ThemePref {
  try {
    const t = localStorage.getItem(KEY);
    return t === 'light' || t === 'dark' ? t : 'system';
  } catch {
    return 'system';
  }
}

export function isDark(pref: ThemePref = getTheme()): boolean {
  if (pref === 'system') return window.matchMedia('(prefers-color-scheme: dark)').matches;
  return pref === 'dark';
}

function syncMeta(pref: ThemePref) {
  const metas = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
  if (pref === 'system') {
    metas.forEach((m, i) => {
      m.media = i === 0 ? '(prefers-color-scheme: light)' : '(prefers-color-scheme: dark)';
      m.content = i === 0 ? BG.light : BG.dark;
    });
  } else {
    metas.forEach((m) => {
      m.removeAttribute('media');
      m.content = BG[pref];
    });
  }
}

export function setTheme(pref: ThemePref) {
  try {
    if (pref === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    /* private mode: theme still applies for this session */
  }
  const root = document.documentElement;
  if (pref === 'system') delete root.dataset.theme;
  else root.dataset.theme = pref;
  syncMeta(pref);
}

export function initTheme() {
  syncMeta(getTheme());
}
