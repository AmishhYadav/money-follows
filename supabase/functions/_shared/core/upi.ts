// UPI payment links. The generic `upi://pay` link is defined by NPCI and opens whichever UPI app
// the phone offers; that is the one the app relies on.
//
// The app-specific schemes below open one app directly. They are NOT verified on a device yet
// (HANDOFF.md, open question 5): check GPay, PhonePe and Paytm on the real iPhone before showing
// them as buttons. Until then the UI treats them as optional extras behind the generic link.

import type { Minor } from './types.ts';

/** Same pattern as the `people.upi_id` check in the database. */
const VPA_RE = /^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9.-]{2,64}$/;

export const isValidVpa = (vpa: string | null | undefined): vpa is string => !!vpa && VPA_RE.test(vpa);

export type UpiApp = 'upi' | 'gpay' | 'phonepe' | 'paytm';

/**
 * UNVERIFIED on a device: each app's own URL scheme (base before the `?`). `upi` is the generic,
 * standard link. GPay uses `tez://upi/pay` on Android and `gpay://upi/pay` on iOS; PhonePe
 * `phonepe://pay`; Paytm `paytmmp://pay`. Confirm each, then decide which to show.
 */
export const UNVERIFIED_UPI_APP_SCHEMES: Record<UpiApp, { label: string; base: string }> = {
  upi: { label: 'Any UPI app', base: 'upi://pay' },
  gpay: { label: 'Google Pay', base: 'gpay://upi/pay' },
  phonepe: { label: 'PhonePe', base: 'phonepe://pay' },
  paytm: { label: 'Paytm', base: 'paytmmp://pay' },
};

export interface UpiRequest {
  /** Who gets paid: their UPI ID (VPA). */
  vpa: string;
  /** Their name, shown in the paying app. */
  name?: string | null;
  /** Minor units (paise). Omit to let the payer type it. */
  amount?: Minor | null;
  /** Shown to the payer and in the bank statement; trimmed to 50 characters. */
  note?: string | null;
}

/** 90000 → "900.00". UPI wants rupees with at most two decimals; this never goes through a float. */
export function upiAmount(minor: Minor): string {
  const whole = Math.floor(minor / 100);
  return `${whole}.${String(minor - whole * 100).padStart(2, '0')}`;
}

/** Percent-encode a value, spaces as %20 (some UPI apps read "+" literally). */
const enc = (s: string) => encodeURIComponent(s).replace(/%40/g, '@');

const clean = (s: string, max: number) =>
  s
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();

/** The query a UPI app understands. `null` when the UPI ID is missing or malformed, or the amount isn't a positive whole number of paise. */
function upiQuery(req: UpiRequest): string | null {
  if (!isValidVpa(req.vpa)) return null;
  if (req.amount !== undefined && req.amount !== null && !(Number.isInteger(req.amount) && req.amount > 0)) return null;
  const parts = [`pa=${enc(req.vpa)}`];
  const name = req.name ? clean(req.name, 40) : '';
  if (name) parts.push(`pn=${enc(name)}`);
  if (req.amount) parts.push(`am=${upiAmount(req.amount)}`);
  parts.push('cu=INR');
  const note = req.note ? clean(req.note, 50) : '';
  if (note) parts.push(`tn=${enc(note)}`);
  return parts.join('&');
}

/** `upi://pay?pa=…&pn=…&am=900.00&cu=INR&tn=…`, or null if it can't be built. */
export function upiLink(req: UpiRequest): string | null {
  const q = upiQuery(req);
  return q ? `${UNVERIFIED_UPI_APP_SCHEMES.upi.base}?${q}` : null;
}

/** The generic link first, then each app's own. Empty when the request can't be built. */
export function upiAppLinks(req: UpiRequest): Array<{ app: UpiApp; label: string; url: string }> {
  const q = upiQuery(req);
  if (!q) return [];
  return (Object.keys(UNVERIFIED_UPI_APP_SCHEMES) as UpiApp[]).map((app) => ({
    app,
    label: UNVERIFIED_UPI_APP_SCHEMES[app].label,
    url: `${UNVERIFIED_UPI_APP_SCHEMES[app].base}?${q}`,
  }));
}
