#!/usr/bin/env node
// Screenshot routes on the QA server (start it first: `npm run qa:serve`).
//
//   node scripts/qa/shoot.mjs --out shots --devices iphone,mac --themes light,dark / /activity /plan /insights /people /settings
//
// With no routes it shoots the six top-level screens: / /activity /plan /insights /people /settings.
// Options: --out DIR · --devices LIST · --themes LIST · --tints LIST · --variant student|stress|empty
//          --state signedIn|signedOut · --owner yes|no|offline (signedOut) · --today 2026-11-04T14:30
//          --text small..xxxl · --contrast (Increase Contrast) · --reduced-motion · --hide (hide amounts)
//          --full (whole scroll height) · --scroll PX · --tag NAME (file-name suffix)
//          --engine chromium (only to judge glass blur; WebKit can't draw it headless)
// Files are named <route>-<device>-<theme>[-<tint>][-tag].png. Page errors are printed after each shot.

import { closeBrowser, open, shot } from './harness.mjs';

const FLAGS = new Set(['full', 'contrast', 'reduced-motion', 'hide']);
const args = process.argv.slice(2);
const opt = { out: 'qa-shots', devices: 'iphone', themes: 'light', variant: 'student', state: 'signedIn' };
const routes = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a.startsWith('--') && FLAGS.has(a.slice(2))) opt[a.slice(2)] = true;
  else if (a.startsWith('--')) opt[a.slice(2)] = args[++i];
  else routes.push(a);
}
if (!routes.length) routes.push('/', '/activity', '/plan', '/insights', '/people', '/settings');

const slug = (route) => (route === '/' ? 'home' : route.replace(/^\//, '').replace(/[/?=&]+/g, '-')) || 'root';

let failed = false;
try {
  for (const route of routes) {
    for (const device of opt.devices.split(',')) {
      for (const theme of opt.themes.split(',')) {
        for (const tint of opt.tints ? opt.tints.split(',') : [undefined]) {
          const s = await open({
            device,
            theme,
            tint,
            path: route,
            variant: opt.variant,
            state: opt.state,
            owner: opt.owner,
            today: opt.today,
            text: opt.text,
            contrast: opt.contrast ? 'more' : undefined,
            reducedMotion: Boolean(opt['reduced-motion']),
            hideAmounts: Boolean(opt.hide),
            engine: opt.engine,
          });
          if (opt.scroll) {
            await s.page.mouse.wheel(0, Number(opt.scroll));
            await s.page.waitForTimeout(400);
          }
          const file = `${opt.out}/${slug(route)}-${device}-${theme}${tint ? `-${tint}` : ''}${opt.tag ? `-${opt.tag}` : ''}.png`;
          await shot(s.page, file, { fullPage: Boolean(opt.full) });
          console.log(file);
          for (const e of s.errors) console.log(`  ! ${e}`);
          try {
            await s.close();
          } catch (err) {
            console.error(String(err));
            failed = true;
          }
        }
      }
    }
  }
} finally {
  await closeBrowser();
}
process.exit(failed ? 1 : 0);
