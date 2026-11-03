# Visual QA harness

Screenshots of every Money Follows screen, signed in, with realistic money, and no Supabase involved.

- `vite.qa.config.ts` runs the app on <http://localhost:5199> with `SUPABASE_URL` set to `http://localhost:5199/__mock`. HMR is off, so an edit never reloads a page mid-screenshot; each new page gets the latest code.
- `harness.mjs` opens Playwright WebKit pages (devices, theme, tint, text size, contrast, clock) and routes everything under `/__mock` to `mock.mjs`. Requests to any `supabase.co` host are aborted and fail the run, so QA can't reach the real project or take the single owner slot.
- `mock.mjs` is an in-memory Supabase: PostgREST (filters, `order=updated_at,id`, `offset`/`limit` paging, `Content-Range`, `.single()`), auth (a fake signed-in owner), Storage (receipts), the `api` function (`account`, `push`) and a Realtime socket. Writes are kept in memory and checked like the real database (integer money, CHECKs, unique indexes, foreign keys, cascades), so a bad write in the app is rejected and the sync engine reverts it, as it would in production.
- `fixture.mjs` builds the fake money (see Fixtures). `fixture.d.mts` and `mock.d.mts` are type declarations so `tests/fixture.test.ts` type-checks.

## Run

```sh
npm run qa:serve                       # leave running
npm run qa:shoot -- --out qa-shots --devices iphone,mac --themes light,dark
```

With no routes `qa:shoot` shoots `/`, `/activity`, `/plan`, `/insights`, `/people` and `/settings`; list routes to shoot others. Files are named `<route>-<device>-<theme>[-<tint>][-tag].png` (`/` is `home`).

`shoot.mjs` options: `--variant student|stress|empty`, `--state signedIn|signedOut`, `--owner yes|no|offline` (signedOut), `--today 2026-11-04T14:30` (Asia/Kolkata wall clock; default is the real current time), `--tints indigo,blue,mint,ink`, `--text small|default|large|xl|xxl|xxxl`, `--contrast` (Increase Contrast), `--reduced-motion`, `--hide` (hide amounts), `--full`, `--scroll 600`, `--tag name`, `--engine chromium`.

Devices: `iphone` (402x874, DPR 3, touch, installed app with the home indicator inset), `iphone-notch` (same with a 62px top inset), `iphone-se`, `iphone-max` (440x956), `iphone-safari` (before install), `mac` (1440x900, DPR 2), `mac-small` (1024x720, the sidebar breakpoint).

## Hands-on preview

`npm run qa:preview` opens a visible WebKit window with the student's money and a running clock. Click through anything; writes stay in memory until the window closes. Links out to the internet are blocked like every other request outside localhost.

```sh
npm run qa:preview                                   # iPhone, light, student
npm run qa:preview -- mac dark                       # positional: any device name, light or dark
npm run qa:preview -- --variant stress --tint mint   # 10,000 transactions, mint tint
npm run qa:preview -- "?variant=empty&theme=dark"    # the same options as a query string
```

Keys (flag or query): `device`, `theme`, `variant`, `tint`, `path`, `text`, `today`, `signedOut`, `hideAmounts`, `reducedMotion`, `contrast`, `engine`. The empty variant is signed in but not onboarded, so it opens on Setup; add `--signedOut` for Welcome.

## Scripting interactions

```js
import { open, closeBrowser } from '/Users/amish/Claude_TP/money-follows/scripts/qa/harness.mjs';

const s = await open({ device: 'iphone', theme: 'dark', tint: 'mint', variant: 'student', path: '/plan' });
await s.click('Goals');                              // a button, link or tab by name; "css=.fab" for a selector
await s.shot('qa-shots/goals.png');                  // add { fullPage: true } for the whole scroll height
await s.goto('/people');                             // open another route and wait for it to settle
s.backend.remoteEdit('accounts', id, { name: 'X' }); // an edit "from another device", pushed over Realtime
s.backend.db.goals[0].name = 'Laptop';               // or change the mock rows, then s.reload()
console.log(s.errors, s.backend.log.length);         // page errors and console.error lines; mock request log
await s.close();                                     // throws if anything tried to reach Supabase
await closeBrowser();
```

`open()` options: `device`, `theme` (light | dark), `path`, `variant` (student | stress | empty), `state` (signedIn | signedOut), `today`, `tint` (indigo | blue | mint | ink), `hideAmounts`, `reducedMotion`, `contrast: 'more'`, `text` (small | default | large | xl | xxl | xxxl, or a pixel size), `owner`, `signIn: 'fail'`, `latency` (ms), `restDown`, `engine`, `headed`, `liveClock`, `fixture` (a prebuilt one). It returns `{ page, context, backend, fixture, leaks, errors, goto, reload, settle, shot, click, close }`. The harness also exports `settle`, `shot`, `DEVICES`, `TEXT_SIZES`, `buildFixture`, `chromium`, `webkit` and `devices`, so scripts outside the repo need no Playwright install of their own.

How the options reach the app:

- Tint: seeds `localStorage` `mf:prefs` (`{"tint": "mint"}`, plus `"hideAmounts": true`). Theme: the browser's colour scheme.
- Text size: sets `--dynamic-type` (what `applyDynamicType` in `src/lib/device.ts` writes) on touch devices, and the root font size on the Mac, where the app uses a fixed 16px.
- Contrast: Playwright's `contrast: 'more'`. `glass.css` swaps glass for solid under `prefers-contrast: more` and `prefers-reduced-transparency`, so this one switch checks both.
- Storage is seeded once per tab (a `sessionStorage` flag), so a reload keeps what the app saved since, such as the theme.

## Fixtures

`buildFixture({ today, variant })` returns `{ user, profile, rows, now, variant }`. `rows` has one array per synced table (the `TABLES` list in `src/data/store.ts`), with every field of its type in `supabase/functions/_shared/core/types.ts`, UUID ids, ISO timestamps, `deleted_at: null` unless soft-deleted, and money as integer paise. `summarize(fixture)` prints the headline numbers; `node scripts/qa/fixture.mjs [student|stress|empty] [today]` shows them.

- Dates are relative to `today`, so the preview always looks current: rent is due in 2 days, a YouTube Premium trial ends in 3, Jio recharges in 5, last month holds the Goa trip. Each calendar day's events come from a PRNG seeded by that day, so a day looks the same on every run.
- **student**: about 6 months of a Bengaluru college student's money, about 630 transactions. HDFC savings, cash, an ICICI Amazon Pay card (limit ₹50,000, statement day 18, due day 5), a Paytm wallet, mutual funds and a phone EMI. Mostly UPI, with Swiggy and Zomato at night, metro on weekdays, chai in cash, subscriptions on the card, refunds, one cash reconcile, card-bill and wallet top-up transfers, ₹15,000 allowance around the 1st, a stipend and freelance gigs. Five friends, a Goa trip group with six shared expenses from mixed payers (one paid by a friend), more splits, settle-ups, a lend with a due date and a borrow. Budgets (overall ₹22,000, food, transport, shopping with rollover, subscriptions) plus one override for this month. Recurrings, three goals (laptop 34%, emergency fund 72%, concert tickets reached and not yet celebrated), three review-inbox SMS items, templates, rules, a Claude monthly note, weekly net worth snapshots, and a few soft-deleted rows for Recently deleted.
- **stress**: the same entities with about 10,500 transactions over 3 years and weekly snapshots for all of it. Use it to check list scrolling, charts and the glass-layer budget.
- **empty**: a fresh account with `onboarded_at: null` and no rows, to preview Welcome and Setup.

The current month is shaped so the budget screens show every state once the month is well under way: food climbs to about 82% of its budget, shopping goes over, overall spending stays a little under the straight-line plan. Early in the month everything is proportionally smaller, and rent is a lump that lands on its due date. For the full picture, shoot with `--today` on the 22nd to 26th of a month.

Shared rules the fixture follows: a split expense counts only my share (`my_share`), a friend-paid expense has `account_id: null` and `paid_by_person_id`, refunds are income in an expense category, transfers have `to_account_id`, and `amount_base` equals `amount` for INR. Budgets sit on parent categories, while transactions use the child categories (Food delivery, Metro and bus, and so on), so budget totals must include children.

`tests/fixture.test.ts` checks all of this, plus the mock backend's PostgREST behaviour: `npx vitest run tests/fixture.test.ts`.

## Limits

- Headless WebKit draws the tint of `backdrop-filter` but not the blur. Glass chrome looks see-through in WebKit shots; judge the blur with `engine: 'chromium'` (Chromium doesn't render SF Pro or SF Rounded, so use WebKit for everything else).
- The public share page (`/s/<token>`), `capture`, `mcp` and `tick` routes of the `api` function are not mocked and answer 404 "Not available yet", like the real function today. Add one with `backend.routes.share = ({ method, sub, body }) => ({ status: 200, headers: {...}, body: '...' })`.
- No real keyboard, push permission prompt, share sheet or Face ID. Simulate the iPhone keyboard by shrinking the viewport (`page.setViewportSize`).
- Receipt photos are a grey placeholder picture.
