// Haptics with intent. iOS Safari has no vibration API; the one tick it gives a web page comes
// from toggling a native <input switch> (lib/device.ts). That trick may stop working in a future
// iOS, so haptics are always an extra, never the only feedback. Call from inside a user gesture.
//
//   tick     selection change: a category chosen, a keypad key, a chart point while scrubbing
//   success  something was recorded or reached (a saved expense, a goal at 100%)
//   warning  a limit was crossed (a budget at 100%), or a destructive action confirmed

import { haptic as tickOnce } from './device';
import { usePrefs } from './prefs';

export type HapticKind = 'tick' | 'success' | 'warning';

let lastTick = 0;

export function haptic(kind: HapticKind = 'tick') {
  if (!usePrefs.getState().haptics) return;
  if (kind === 'tick') {
    // A scrub fires many ticks; the Taptic Engine blurs anything closer than ~35ms.
    const now = performance.now();
    if (now - lastTick < 35) return;
    lastTick = now;
    tickOnce();
    return;
  }
  tickOnce();
  // A second beat reads as "done" (success) or "careful" (warning, slower), as close as a web page can get.
  window.setTimeout(tickOnce, kind === 'success' ? 110 : 180);
}
