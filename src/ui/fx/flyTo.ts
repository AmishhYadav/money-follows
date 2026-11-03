// The record flight, the app's signature moment ("money follows"): after Save, a pill in the
// category's colour ("−₹240 · Food") springs from the Save button along an arc to where the money
// went (the Home total, the Activity tab) and shrinks into it. The target bumps as it lands.
// Income flies upward into the balance as a green "+₹".
//
// Imperative on purpose: the sheet is closing and React is re-rendering the destination while the
// pill flies, so the pill lives outside React in a fixed layer and moves with the Web Animations
// API (transform and opacity only). Under Reduce Motion there is no flight; the caller's toast and
// the row's colour wash carry the feedback.

import type { ColorName } from '@core/types.ts';
import { cssEase } from '../Motion';
import { prefersReducedMotion } from '@/lib/platform';

export interface Flight {
  /** Where the pill starts (usually the Save button's rect). */
  from: DOMRect;
  /** Destinations in order of preference: values of `data-fly` on elements. The first one on screen wins. */
  to: string[];
  label: string;
  color: ColorName;
  income?: boolean;
}

function visibleTarget(names: string[]): HTMLElement | null {
  for (const name of names) {
    const els = document.querySelectorAll<HTMLElement>(`[data-fly="${name}"]`);
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && !el.closest('[data-role="under"], [data-role="hidden"]')) return el;
    }
  }
  return null;
}

/** Point on a quadratic Bézier. */
function bez(a: number, c: number, b: number, t: number) {
  const u = 1 - t;
  return u * u * a + 2 * u * t * c + t * t * b;
}

export function flyTo(f: Flight): Promise<void> {
  const target = visibleTarget(f.to);
  if (!target || prefersReducedMotion()) return Promise.resolve();

  const pill = document.createElement('div');
  pill.setAttribute('aria-hidden', 'true');
  pill.dataset.c = f.color;
  pill.textContent = f.label;
  pill.style.cssText = [
    'position:fixed',
    'left:0',
    'top:0',
    'z-index:80',
    'pointer-events:none',
    'padding:8px 14px',
    'border-radius:9999px',
    'font:600 15px/1.2 var(--font-rounded)',
    'font-variant-numeric:tabular-nums',
    'white-space:nowrap',
    // Soft plate with dark ink reads at AA for every category colour (white on orange or mint doesn't).
    f.income ? 'background:var(--color-good-fill);color:#fff' : 'background:var(--c-soft);color:var(--c-ink)',
    'box-shadow:0 0 0 1px color-mix(in oklab, var(--c, #888) 35%, transparent), 0 10px 24px -10px rgb(0 0 0 / 0.45), inset 0 1px 0 rgb(255 255 255 / 0.35)',
    'will-change:transform,opacity',
  ].join(';');
  document.body.appendChild(pill);

  const pw = pill.offsetWidth;
  const ph = pill.offsetHeight;
  const t = target.getBoundingClientRect();
  const x0 = f.from.left + f.from.width / 2 - pw / 2;
  const y0 = f.from.top + f.from.height / 2 - ph / 2;
  const x1 = t.left + t.width / 2 - pw / 2;
  const y1 = t.top + t.height / 2 - ph / 2;
  // The arc bows up and to the side: income rises steeply, spending swings over.
  const cx = (x0 + x1) / 2 + (x1 >= x0 ? -1 : 1) * Math.min(90, Math.abs(x1 - x0) * 0.4);
  const cy = Math.min(y0, y1) - (f.income ? 140 : 90);

  const steps = 14;
  const frames: Keyframe[] = [];
  for (let i = 0; i <= steps; i++) {
    const p = i / steps;
    const x = bez(x0, cx, x1, p);
    const y = bez(y0, cy, y1, p);
    // Pops in (0.86 → 1.06), holds, then shrinks into the target.
    const s = p < 0.12 ? 0.86 + (p / 0.12) * 0.2 : p < 0.55 ? 1.06 - ((p - 0.12) / 0.43) * 0.06 : 1 - ((p - 0.55) / 0.45) * 0.62;
    frames.push({
      offset: p,
      transform: `translate3d(${x}px, ${y}px, 0) scale(${s})`,
      opacity: p > 0.82 ? Math.max(0, 1 - (p - 0.82) / 0.18) : 1,
    });
  }

  return new Promise((resolve) => {
    const anim = pill.animate(frames, { duration: 620, easing: cssEase('--ease-in-out'), fill: 'forwards' });
    const land = () => {
      pill.remove();
      target.classList.remove('m-land');
      void target.offsetWidth; // restart the bump if it was already running
      target.classList.add('m-land');
      window.setTimeout(() => target.classList.remove('m-land'), 500);
      resolve();
    };
    anim.onfinish = land;
    anim.oncancel = land;
  });
}
