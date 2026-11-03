// iOS niceties: Dynamic Type sizing and taptic feedback.

import { isIOS } from './platform';

/** Match the root font size to the iPhone's Text Size setting (capped for layout). */
export function applyDynamicType() {
  if (!window.matchMedia('(pointer: coarse)').matches) return;
  const probe = document.createElement('span');
  probe.style.cssText = 'font: -apple-system-body; position: absolute; visibility: hidden; pointer-events: none;';
  probe.textContent = 'x';
  document.body.appendChild(probe);
  const size = parseFloat(getComputedStyle(probe).fontSize);
  probe.remove();
  if (Number.isFinite(size) && size > 0) {
    const clamped = Math.min(Math.max(size, 15), 23);
    document.documentElement.style.setProperty('--dynamic-type', `${clamped}px`);
  }
}

/**
 * Light taptic tick. iOS Safari has no vibration API, but toggling a native
 * `<input switch>` produces the system haptic, so we click a hidden one.
 * Must run inside a user gesture.
 */
export function haptic() {
  try {
    if (!isIOS) {
      navigator.vibrate?.(8);
      return;
    }
    const label = document.createElement('label');
    label.ariaHidden = 'true';
    label.style.display = 'none';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    label.appendChild(input);
    document.head.appendChild(label);
    label.click();
    label.remove();
  } catch {
    /* haptics are a nicety */
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position: fixed; opacity: 0; pointer-events: none;';
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}
