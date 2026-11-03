// A hands-on preview: Money Follows in a visible window with the QA student's money and a running clock,
// answered by the in-memory mock (nothing reaches Supabase, and no account is created).
// Needs `npm run qa:serve` running. Changes last until the window is closed; close it or press Ctrl-C to stop.
//
//   npm run qa:preview                                   iPhone size, light, the student fixture
//   npm run qa:preview -- mac dark                       positional shortcuts: any device name, light or dark
//   npm run qa:preview -- --variant stress --tint mint   10,000 transactions, mint tint
//   npm run qa:preview -- "?variant=empty&theme=dark"    the same options written as a query string
//
// Options (flag or query key): device, theme, variant (student|stress|empty), tint (indigo|blue|mint|ink),
// path, text (small..xxxl), today (2026-11-04T14:30), signedOut, hideAmounts, reducedMotion, contrast, engine.

import { DEVICES, TINTS, closeBrowser, open } from './harness.mjs';

const BOOLEAN = new Set(['signedOut', 'hideAmounts', 'reducedMotion', 'contrast', 'hide', 'dark', 'light']);
const opts = {};
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a.startsWith('?')) {
    for (const [k, v] of new URLSearchParams(a)) opts[k] = v === '' ? 'true' : v;
  } else if (a.startsWith('--')) {
    const key = a.slice(2);
    if (BOOLEAN.has(key) && (args[i + 1] === undefined || args[i + 1].startsWith('-'))) opts[key] = 'true';
    else opts[key] = args[++i];
  } else if (a in DEVICES) opts.device = a;
  else if (a === 'dark' || a === 'light') opts.theme = a;
  else if (a === 'student' || a === 'stress' || a === 'empty') opts.variant = a;
  else if (TINTS.includes(a)) opts.tint = a;
  else if (a.startsWith('/')) opts.path = a;
  else throw new Error(`Don't know what "${a}" means. See the options at the top of scripts/qa/preview.mjs.`);
}
const yes = (v) => v === 'true' || v === '1' || v === 'yes';

const s = await open({
  device: opts.device ?? 'iphone',
  theme: opts.theme ?? (yes(opts.dark) ? 'dark' : 'light'),
  variant: opts.variant ?? 'student',
  tint: opts.tint,
  path: opts.path ?? '/',
  text: opts.text,
  today: opts.today,
  state: yes(opts.signedOut) ? 'signedOut' : 'signedIn',
  hideAmounts: yes(opts.hideAmounts) || yes(opts.hide),
  reducedMotion: yes(opts.reducedMotion),
  contrast: yes(opts.contrast) ? 'more' : undefined,
  engine: opts.engine,
  headed: true,
  liveClock: true,
});
const f = s.fixture;
console.log(`Money Follows preview (${opts.device ?? 'iphone'}, ${opts.theme ?? 'light'}, ${f.variant}): ${f.now.date}, ${f.rows.transactions.length} transactions. Close the window to stop.`);
await s.page.waitForEvent('close', { timeout: 0 });
if (s.errors.length) console.log(`Page errors:\n${s.errors.join('\n')}`);
await s.close();
await closeBrowser();
