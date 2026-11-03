// Visual QA harness: drives the dev app in Playwright against a mock Supabase.
//
// The QA dev server (vite.qa.config.ts) builds the app with SUPABASE_URL pointing at
// http://localhost:5199/__mock. Every request there is answered by mock.mjs from an in-memory copy
// of fixture.mjs. Anything addressed to a real supabase.co host is aborted and reported, so QA can
// never touch the real project or take the single owner slot.
//
//   import { open, shot, closeBrowser } from './scripts/qa/harness.mjs';
//   const s = await open({ device: 'iphone', theme: 'dark', path: '/plan', variant: 'student' });
//   await s.shot('qa-shots/plan.png');
//   await s.click('Goals');
//   await s.close();            // throws if anything tried to reach Supabase
//   await closeBrowser();

import { chromium, webkit, devices } from 'playwright';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { TZ, buildFixture, resolveNow } from './fixture.mjs';
import { createBackend, session } from './mock.mjs';

export const APP = 'http://localhost:5199';
const MOCK = `${APP}/__mock`;

/**
 * Screen sizes. iPhones run as the installed Home Screen app: with the `default` status-bar style
 * the web view starts below the status bar, so the top inset is 0 and only the home indicator inset
 * (34px) remains. `iphone-notch` checks the --sat paths for content under the status bar.
 */
export const DEVICES = {
  iphone: { viewport: { width: 402, height: 874 }, scale: 3, touch: true, ua: devices['iPhone 15 Pro'].userAgent, safe: [0, 34], standalone: true },
  'iphone-notch': { viewport: { width: 402, height: 874 }, scale: 3, touch: true, ua: devices['iPhone 15 Pro'].userAgent, safe: [62, 34], standalone: true },
  'iphone-se': { viewport: { width: 375, height: 647 }, scale: 2, touch: true, ua: devices['iPhone SE'].userAgent, safe: [0, 0], standalone: true },
  'iphone-max': { viewport: { width: 440, height: 956 }, scale: 3, touch: true, ua: devices['iPhone 15 Pro Max'].userAgent, safe: [0, 34], standalone: true },
  /** iPhone Safari before installing (browser toolbars visible). */
  'iphone-safari': { viewport: { width: 402, height: 740 }, scale: 3, touch: true, ua: devices['iPhone 15 Pro'].userAgent, safe: [0, 0], standalone: false },
  mac: { viewport: { width: 1440, height: 900 }, scale: 2, touch: false, safe: [0, 0], standalone: true },
  'mac-small': { viewport: { width: 1024, height: 720 }, scale: 2, touch: false, safe: [0, 0], standalone: true },
};

/** Dynamic Type sizes in px (the app clamps the system value to 15..23). */
export const TEXT_SIZES = { small: 15, default: 17, large: 19, xl: 21, xxl: 22, xxxl: 23 };

export const TINTS = ['indigo', 'blue', 'mint', 'ink'];

// Headless WebKit draws the tint of backdrop-filter but not the blur, so glass chrome looks
// see-through in WebKit shots. Use engine: 'chromium' to judge the glass itself; use WebKit
// (default) for everything else, since only WebKit renders SF Pro and SF Rounded (ui-rounded).
const browsers = new Map();
function browser(engine = 'webkit', headed = false) {
  const key = headed ? `${engine}:headed` : engine;
  if (!browsers.has(key)) browsers.set(key, (engine === 'chromium' ? chromium : webkit).launch({ headless: !headed }));
  return browsers.get(key);
}

export async function closeBrowser() {
  for (const p of browsers.values()) await (await p).close();
  browsers.clear();
}

/** Real current time in Asia/Kolkata as "YYYY-MM-DDTHH:MM", so the default preview always looks current. */
export function nowIST() {
  const r = resolveNow(undefined);
  return `${r.date}T${String(Math.floor(r.min / 60)).padStart(2, '0')}:${String(r.min % 60).padStart(2, '0')}`;
}

/**
 * Opens one page on the QA server.
 * @param {object} o
 * @param {keyof DEVICES} [o.device]   'iphone' (402x874, touch, DPR 3; default) or 'mac' (1440x900); also 'iphone-notch', 'iphone-se', 'iphone-max', 'iphone-safari', 'mac-small'
 * @param {'light'|'dark'} [o.theme]
 * @param {string} [o.path]            route to open, e.g. '/plan'
 * @param {'student'|'stress'|'empty'} [o.variant]  which fixture (see fixture.mjs). 'empty' is signed in but not onboarded, so you land on Setup.
 * @param {'signedIn'|'signedOut'} [o.state]  signedOut shows Welcome (sign in, or create the account when owner is 'no')
 * @param {string} [o.today]           Asia/Kolkata wall clock "2026-11-04T14:30" or just a date. Default: the real current time
 * @param {'indigo'|'blue'|'mint'|'ink'} [o.tint]  seeds localStorage mf:prefs
 * @param {boolean} [o.hideAmounts]    seeds mf:prefs so every amount shows as dots
 * @param {boolean} [o.reducedMotion]
 * @param {'more'} [o.contrast]        Increase Contrast; the app swaps glass for solid surfaces, as it does for Reduce Transparency
 * @param {'small'|'default'|'large'|'xl'|'xxl'|'xxxl'|number} [o.text]  Dynamic Type (xxxl = 23px). Mac: sets the root font size
 * @param {'yes'|'no'|'offline'} [o.owner]  signedOut only: whether an account exists
 * @param {'ok'|'fail'} [o.signIn]     what the mock does with a password sign-in
 * @param {number} [o.latency]         ms added to every mock response
 * @param {boolean} [o.restDown]       every table read and write fails with 503
 * @param {'webkit'|'chromium'} [o.engine]  chromium only to judge backdrop blur
 * @param {boolean} [o.headed]         a visible window (a hands-on preview)
 * @param {boolean} [o.liveClock]      let time run from `today` instead of freezing it
 * @param {object} [o.fixture]         a prebuilt fixture, instead of building one from variant and today
 */
export async function open(o = {}) {
  const device = DEVICES[o.device ?? 'iphone'];
  if (!device) throw new Error(`Unknown device ${o.device}. Use one of: ${Object.keys(DEVICES).join(', ')}`);
  const theme = o.theme ?? 'light';
  const signedOut = (o.state ?? 'signedIn') === 'signedOut';
  const variant = o.variant ?? 'student';
  if (o.tint && !TINTS.includes(o.tint)) throw new Error(`Unknown tint ${o.tint}. Use one of: ${TINTS.join(', ')}`);

  const fixture = o.fixture ?? buildFixture({ today: o.today ?? o.now ?? nowIST(), variant });
  const nowMs = fixture.now.ms;
  const backend = createBackend(fixture, { nowMs, owner: o.owner ?? 'yes', signIn: o.signIn ?? 'ok', latency: o.latency, restDown: o.restDown });

  const context = await (await browser(o.engine, o.headed)).newContext({
    viewport: device.viewport,
    deviceScaleFactor: device.scale,
    isMobile: device.touch,
    hasTouch: device.touch,
    ...(device.ua ? { userAgent: device.ua } : {}),
    colorScheme: theme,
    reducedMotion: o.reducedMotion ? 'reduce' : 'no-preference',
    ...(o.contrast === 'more' ? { contrast: 'more' } : {}),
    timezoneId: TZ,
    locale: 'en-IN',
  });

  const leaks = [];
  const errors = [];
  // The last route registered runs first: catch real Supabase traffic, then the mock, then block the rest of the internet.
  const isSupabase = (url) => /(^|\.)supabase\.(co|com|in)$/.test(url.hostname);
  await context.route((url) => url.hostname !== 'localhost', (route) => route.abort('blockedbyclient'));
  await context.route(`${MOCK}/**`, async (route) => {
    const req = route.request();
    const reply = await backend.request({
      method: req.method(),
      url: req.url(),
      headers: await req.allHeaders(),
      body: req.postData() ?? '',
      bodyBuffer: req.postDataBuffer(),
    });
    if (reply.abort) return route.abort('internetdisconnected');
    return route.fulfill({ status: reply.status, headers: reply.headers, body: reply.body });
  });
  await context.route(isSupabase, (route) => {
    leaks.push(route.request().url());
    return route.abort('blockedbyclient');
  });
  await context.routeWebSocket(isSupabase, (ws) => {
    leaks.push(ws.url());
    ws.close();
  });
  await context.routeWebSocket(/\/__mock\/realtime\//, (ws) => backend.attachSocket(ws));

  const textPx = typeof o.text === 'number' ? o.text : o.text ? TEXT_SIZES[o.text] : undefined;
  if (o.text && !textPx) throw new Error(`Unknown text size ${o.text}. Use one of: ${Object.keys(TEXT_SIZES).join(', ')} or a number`);

  await context.addInitScript(
    ({ auth, prefs, safe, textPx, standalone, touch }) => {
      // Seed once per tab: a reload keeps what the app saved since (theme, prefs), a new tab starts clean.
      try {
        if (!sessionStorage.getItem('__qa_seeded')) {
          localStorage.clear();
          if (auth) localStorage.setItem('mf-auth', JSON.stringify(auth));
          if (prefs) localStorage.setItem('mf:prefs', JSON.stringify(prefs));
          sessionStorage.setItem('__qa_seeded', '1');
        }
      } catch {
        /* storage blocked: the app still renders */
      }
      if (standalone && touch) {
        Object.defineProperty(navigator, 'standalone', { get: () => true, configurable: true });
        const real = window.matchMedia.bind(window);
        window.matchMedia = (q) =>
          /display-mode:\s*standalone/.test(q)
            ? { matches: true, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }
            : real(q);
      }
      // Safe-area insets and Dynamic Type. The app reads --dynamic-type on touch screens (applyDynamicType in
      // src/lib/device.ts) and a plain 16px on the Mac, so a Mac text size overrides the root font size instead.
      const css = `:root{--sat:${safe[0]}px!important;--sab:${safe[1]}px!important;${touch ? `--dynamic-type:${textPx ?? 17}px!important;` : ''}}${!touch && textPx ? `html{font-size:${textPx}px!important}` : ''}`;
      const add = () => {
        const style = document.createElement('style');
        style.dataset.qa = '';
        style.textContent = css;
        document.head.appendChild(style);
      };
      if (document.head) add();
      else document.addEventListener('DOMContentLoaded', add);
    },
    {
      auth: signedOut ? null : session(nowMs, fixture.user),
      prefs: o.tint || o.hideAmounts ? { ...(o.tint ? { tint: o.tint } : {}), ...(o.hideAmounts ? { hideAmounts: true } : {}) } : null,
      safe: device.safe,
      textPx,
      standalone: device.standalone,
      touch: device.touch,
    },
  );

  const page = await context.newPage();
  // Frozen by default so screenshots are repeatable; a live clock starts at `today` and keeps running.
  if (o.liveClock) await page.clock.install({ time: new Date(nowMs) });
  else await page.clock.setFixedTime(new Date(nowMs));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });

  await page.goto(`${APP}${o.path ?? '/'}`);
  await settle(page);

  const session_ = {
    page,
    context,
    backend,
    fixture,
    /** Real-Supabase requests that were blocked. Must stay empty. */
    leaks,
    /** Page errors and console.error lines seen so far. */
    errors,
    /** Go to another route (a full page load, keeping prefs and the synced store) and wait for it to settle. */
    async goto(path, ms) {
      await page.goto(`${APP}${path}`);
      await settle(page, ms);
    },
    async reload(ms) {
      await page.reload();
      await settle(page, ms);
    },
    settle: (ms) => settle(page, ms),
    shot: (file, opts) => shot(page, file, opts),
    /**
     * Click a button, link or tab by its visible name or aria-label (a string or RegExp), or a CSS selector
     * written as "css=.fab". Waits for the screen to settle afterwards.
     */
    async click(target, { ms } = {}) {
      await locate(page, target).click();
      await settle(page, ms ?? 450);
    },
    async close() {
      await context.close();
      if (leaks.length) throw new Error(`QA tried to reach Supabase:\n${leaks.join('\n')}`);
    },
  };
  return session_;
}

function locate(page, target) {
  if (typeof target === 'string' && target.startsWith('css=')) return page.locator(target.slice(4)).first();
  // Buttons, links and tabs by accessible name first; plain text as the last resort.
  let found = page.getByRole('button', { name: target });
  for (const role of ['link', 'tab', 'menuitem', 'switch', 'checkbox']) found = found.or(page.getByRole(role, { name: target }));
  return found.or(page.getByText(target)).first();
}

/** Waits until the splash is gone, fonts are in and entry animations have finished. */
export async function settle(page, ms = 700) {
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]') && document.querySelector('#root')?.childElementCount, null, { timeout: 15000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(ms);
}

/** Viewport screenshot (what the user sees). Pass `{ fullPage: true }` for the whole scroll height. */
export async function shot(page, file, opts = {}) {
  mkdirSync(dirname(file), { recursive: true });
  await page.screenshot({ path: file, animations: 'disabled', caret: 'hide', ...opts });
  return file;
}

/** Re-exported so scripts outside the repo don't need their own Playwright install. */
export { chromium, webkit, devices, buildFixture };
