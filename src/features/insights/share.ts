// Recap and year cards as PNG images to share. The card is drawn on a canvas (1080 x 1350) from the
// same figures the screen shows, in the colours of the current theme, then handed to the share sheet
// as a file, or downloaded where files can't be shared. Amounts arrive already formatted, so Hide
// amounts holds: a hidden card is dots, not numbers.

import type { ColorName } from '@core/types.ts';

export interface ShareRow {
  label: string;
  value: string;
  /** Draws a bar under the row, 0–1, in this colour. */
  bar?: { fraction: number; color: ColorName };
}

export interface ShareCard {
  /** "October", "2026". */
  title: string;
  /** The line above the big figure ("You spent"). */
  lead?: string;
  /** The big figure, already formatted. */
  hero?: string;
  /** A sentence under the figure. */
  sub?: string;
  rows?: ShareRow[];
  footer?: string;
}

/** The card as plain text: what is shared alongside the image, and the fallback without one. */
export function shareText(card: ShareCard): string {
  const lines = [card.title, [card.lead, card.hero].filter(Boolean).join(' ')];
  if (card.sub) lines.push(card.sub);
  for (const r of card.rows ?? []) lines.push(`${r.label}: ${r.value}`);
  lines.push('Money Follows');
  return lines.filter(Boolean).join('\n');
}

export const cardFileName = (card: ShareCard) => `money-follows-${card.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'card'}.png`;

/** The colour a token resolves to right now (light-dark() and all), as something a canvas accepts. */
function resolve(token: string, category?: ColorName): string {
  const el = document.createElement('span');
  if (category) el.dataset.c = category;
  el.style.color = `var(${token})`;
  el.style.display = 'none';
  document.body.appendChild(el);
  const color = getComputedStyle(el).color;
  el.remove();
  return color;
}

/** Breaks `text` into lines no wider than `max`. */
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (line && ctx.measureText(next).width > max) {
      lines.push(line);
      line = w;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

const W = 1080;
const H = 1350;
const PAD = 96;
const ROUNDED = 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif';
const TEXT = 'system-ui, -apple-system, "SF Pro Text", sans-serif';

export async function renderCard(card: ShareCard): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No canvas');
  const surface = resolve('--color-surface');
  const ink = resolve('--color-ink');
  const ink2 = resolve('--color-ink-2');
  const ink3 = resolve('--color-ink-3');
  const track = resolve('--color-surface-2');
  const tint = resolve('--tint-fill');

  ctx.fillStyle = surface;
  ctx.fillRect(0, 0, W, H);
  // A soft wash of the tint in the corner, as the app's own backdrop has.
  if (/^rgb\(/.test(tint)) {
    const wash = ctx.createRadialGradient(W * 0.88, -60, 0, W * 0.88, -60, 760);
    wash.addColorStop(0, tint.replace(/rgb\((.*)\)/, 'rgba($1, 0.16)'));
    wash.addColorStop(1, tint.replace(/rgb\((.*)\)/, 'rgba($1, 0)'));
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, W, H);
  }

  ctx.textBaseline = 'alphabetic';
  let y = PAD + 64;
  ctx.fillStyle = ink;
  ctx.font = `700 76px ${TEXT}`;
  ctx.fillText(card.title, PAD, y);

  if (card.lead) {
    y += 120;
    ctx.fillStyle = ink2;
    ctx.font = `500 44px ${TEXT}`;
    ctx.fillText(card.lead, PAD, y);
  }
  if (card.hero) {
    y += 190;
    ctx.fillStyle = ink;
    let size = 188;
    ctx.font = `600 ${size}px ${ROUNDED}`;
    while (ctx.measureText(card.hero).width > W - PAD * 2 && size > 80) {
      size -= 8;
      ctx.font = `600 ${size}px ${ROUNDED}`;
    }
    ctx.fillText(card.hero, PAD, y);
  }
  if (card.sub) {
    y += 24;
    ctx.fillStyle = ink2;
    ctx.font = `400 46px ${TEXT}`;
    for (const line of wrap(ctx, card.sub, W - PAD * 2)) {
      y += 66;
      ctx.fillText(line, PAD, y);
    }
  }
  if (card.rows?.length) {
    y += 120;
    const room = H - PAD - 120 - y;
    const step = Math.min(150, room / card.rows.length);
    for (const r of card.rows) {
      ctx.fillStyle = ink;
      ctx.font = `500 46px ${TEXT}`;
      ctx.textAlign = 'left';
      ctx.fillText(r.label, PAD, y, W - PAD * 2 - 300);
      ctx.font = `600 46px ${ROUNDED}`;
      ctx.textAlign = 'right';
      ctx.fillText(r.value, W - PAD, y);
      ctx.textAlign = 'left';
      if (r.bar) {
        ctx.fillStyle = track;
        ctx.beginPath();
        ctx.roundRect(PAD, y + 24, W - PAD * 2, 16, 8);
        ctx.fill();
        ctx.fillStyle = resolve('--c', r.bar.color);
        ctx.beginPath();
        ctx.roundRect(PAD, y + 24, Math.max(16, (W - PAD * 2) * Math.min(1, r.bar.fraction)), 16, 8);
        ctx.fill();
      }
      y += step;
    }
  }
  ctx.fillStyle = ink3;
  ctx.font = `500 38px ${TEXT}`;
  ctx.textAlign = 'left';
  ctx.fillText(card.footer ?? 'Money Follows', PAD, H - PAD);

  return new Promise((resolveBlob, reject) => canvas.toBlob((b) => (b ? resolveBlob(b) : reject(new Error('Could not make the image'))), 'image/png'));
}

/** Opens the share sheet with the card's image; where files can't be shared, downloads it. Returns what happened. */
export async function shareCard(card: ShareCard): Promise<'shared' | 'saved' | 'cancelled'> {
  const blob = await renderCard(card);
  const file = new File([blob], cardFileName(card), { type: 'image/png' });
  if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: card.title, text: shareText(card) });
      return 'shared';
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
      throw e;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return 'saved';
}
