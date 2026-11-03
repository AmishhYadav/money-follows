// Per-device preferences: the brand tint, hidden amounts and haptics. They live in localStorage
// (not the synced profile) because they describe this screen: amounts can be hidden on the Mac at
// a café and still show on the iPhone. index.html applies the tint before first paint.

import { create } from 'zustand';

export const TINTS = ['indigo', 'blue', 'mint', 'ink'] as const;
export type Tint = (typeof TINTS)[number];

export const TINT_LABEL: Record<Tint, string> = { indigo: 'Indigo', blue: 'Blue', mint: 'Mint', ink: 'Ink' };

export interface Prefs {
  tint: Tint;
  /** Show ₹•••• in place of every amount. */
  hideAmounts: boolean;
  haptics: boolean;
}

const KEY = 'mf:prefs';
const DEFAULTS: Prefs = { tint: 'indigo', hideAmounts: false, haptics: true };

function load(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>;
    return {
      tint: TINTS.includes(raw.tint as Tint) ? (raw.tint as Tint) : DEFAULTS.tint,
      hideAmounts: raw.hideAmounts === true,
      haptics: raw.haptics !== false,
    };
  } catch {
    return DEFAULTS;
  }
}

export const usePrefs = create<Prefs>(() => load());

export function setPrefs(patch: Partial<Prefs>) {
  usePrefs.setState(patch);
  const next = usePrefs.getState();
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* private mode: applies for this session */
  }
  if (patch.tint) document.documentElement.dataset.tint = patch.tint;
}

export function initPrefs() {
  document.documentElement.dataset.tint = usePrefs.getState().tint;
}
