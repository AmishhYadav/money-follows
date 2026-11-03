# Money Follows: session handoff

Last updated 2026-11-04 by Claude (session 1, Phase 0). **Read this first, then continue from "Next steps".**

## Status

**Phase 0 (foundation) is in progress.** Nothing is deployed, nothing is committed (the git repo has no commits yet), and no agent wave has started. Phase 0 ends at the **design hold point**: the owner approves Home and Quick Add before any wave begins.

The approved plan is `~/.claude/plans/i-want-to-start-cozy-wilkinson.md`. Product and design intent: `PRODUCT.md`, `DESIGN.md`. Agent briefs: `FEATURES_PLAN.md`. Working rules: `CLAUDE.md`.

## What the user asked for

A personal finance PWA for iPhone and Mac with every premium feature the paid apps lock behind subscriptions (Copilot, Monarch, YNAB, Splitwise Pro, Money Manager, Spendee, Wallet), built on free hosting and the user's own Claude Pro (a custom connector, never the API). Easy to use, India-first, excellent looking (iOS 26 liquid glass), with satisfying motion and accessible. The user is a design-focused student; the standing process is at most 3 parallel Sonnet agents, Claude reviews every file, and the user sets hold points.

## Decisions locked with the user (2026-11-03)

| Topic | Decision |
|---|---|
| Name / folder | **Money Follows**, `/Users/amish/Claude_TP/money-follows`. Sibling of Chalk (`../chalk`, read-only reference). |
| Look | **Liquid glass** (iOS 26) on floating chrome only; solid content cards; SF Pro for text, SF Rounded for numbers; category carries the colour. Brand tint chosen at the hold point (indigo is the provisional default). |
| People | **Own ledger + share links.** Friends install nothing; a WhatsApp reminder carries a private read-only `/s/<token>` page with UPI pay buttons. Groups, trips, simplified debts. |
| Budgeting | **Flexible + safe-to-spend.** Monthly limit, optional category budgets with rollover, daily safe-to-spend and pacing, bills and EMIs reserved. No zero-based envelope mode. |
| AI | Claude Pro through a custom MCP connector only. Everything Claude adds goes to the review inbox. |
| Process | Phase 0 by Claude alone; then waves A to I, at most 3 Sonnet agents (effort high) per wave; hold points after Phase 0 and each wave. |

## Done

- **Core modules** in `supabase/functions/_shared/core/`: `money.ts` (integer paise, parsing, `en-IN` formatting, compact L/Cr, `allocate`, FX convert, `spokenMoney`), `calc.ts` (keypad expression evaluator), `dates.ts` (zoned dates, periods with a custom month start: `periodOf`, `shiftPeriod`, `daysLeftIn`), `ledger.ts` (balances, my-share `spendParts`, `incomeOf`, refunds net their category), `types.ts`, `defaults.ts` (India-first categories, payment modes, account presets), `text.ts` (payee keys), `format.ts`. Tests: `npm test` runs **50 passing tests in 5 files**: 34 in the core and store files (money, calc and periods 16, ledger 8, store and outbox 10) plus nav-model 14 and webpush 2.
- **Database:** both migrations are applied to the live project: `20261104000000_init.sql` (every table, RLS, the single-owner guard, realtime, the private `receipts` bucket) and `20261104000100_server.sql` (pg_cron, pg_net, Vault secret helpers, the nightly tombstone purge and notification-log prune). `20261104000200_tick.sql` (the per-minute `tick` schedule) is **pending**: it is applied after `api` is deployed.
- **Data layer** (`src/data/`): `store.ts` and `sync.ts` rewritten for finance scale: per-table IndexedDB snapshots (`mf:v1:<user>:t:<table>`), delta pull by an `updated_at` cursor per table (5-minute overlap, daily id reconcile), soft-delete tombstones (`remove` / `restore` / `purge`, children cascaded with one timestamp), outbox with coalescing and retry. `hooks.ts` adds `useLedger`, `usePeriod`, `usePeriodSummary`, `useMoneyFormat`, `useNow`, `useToday` through a `DerivedProvider`. `auth.ts` and `supabase.ts` are carried over from Chalk.
- **Design tokens and CSS:** `src/styles/index.css` (canvas, ink, lines, income/status, four tints, 13-colour category palette, radii, type scale, easings and springs, `type-display` / `num-money` / `num-display`, `card`, `hero`, `material`, `ambient`, `pressable`, `cat-plate`), `glass.css` (`glass`, `glass-dense`, `glass-rim`, `glass-static`, `glass-press`, `fab`, the tab capsule, `side-glass`, Reduce Transparency / Increase Contrast / forced-colors fallbacks) and `motion.css` (every `m-*` class).
- **UI primitives:** `src/ui/Amount.tsx`, `CategoryIcon.tsx`, `Card.tsx`, `Progress.tsx` (`ProgressBar` with pace tick, `Ring`), `icons.tsx`, `fx/flyTo.ts`, `fx/Bloom.tsx`, `fx/LiquidFill.tsx`, `fx/RollingAmount.tsx` (`RollingText`), `src/lib/haptics.ts`, `prefs.ts`. The Chalk UI kit is copied: `Sheet`, `Screen`, `List`, `Controls`, `Toast`, `SwipeRow`, `Lens`, `Motion`, `Button`, `Spinner`, `layers`.
- **Docs:** `CLAUDE.md`, `PRODUCT.md`, `DESIGN.md`, `HANDOFF.md`, `FEATURES_PLAN.md` (this session).

## In progress

- **App shell and the Home + Quick Add prototype** (lead): navigation (5 tabs + floating +, Mac sidebar), `src/features/home/`, `src/features/quickadd/`, route table, Welcome and Setup. `src/app/routes.tsx`, `Navigation.tsx` and `api/index.ts` still contain Chalk's screens and routes until this lands.
- **`api` skeleton** (agent): account, push, tick, mcp skeleton, share and capture routes under `supabase/functions/api/**`.
- **QA fixture and harness** (agent): `scripts/qa/**`: six months of student data, a 10k-transaction stress fixture, `qa:preview`. `scripts/qa/README.md` and `fixture.mjs` are still Chalk's until it lands.
- **Docs** (this file's author): done at the time of writing; revisit if the lead renames things.

## Live IDs

| What | Value |
|---|---|
| Supabase project | `Money Follows`, ref **`otlwlmrwgirdujntscjk`**, org **"AmishhYadav"**, free tier |
| API URL | `https://otlwlmrwgirdujntscjk.supabase.co` |
| Function base | `https://otlwlmrwgirdujntscjk.supabase.co/functions/v1/api` |
| Publishable key | `sb_publishable_8drVkkOJrYEFqJF3C82Gfw_b1TE_Oan` (public; already in `src/config.ts`) |
| Vercel project | `money-follows`: **planned, not created.** Intended URL `https://money-follows.vercel.app` (already set as `APP_URL` in `supabase/functions/_shared/config.ts`; check it is free when creating). Vercel team slug for the user: `amishs-projects-ac0cba2c`. |
| GitHub repo | **Not created yet** (private, under `AmishhYadav`, when first pushing). |
| Connector / shortcut keys | `mfc_…` / `mfs_…`; only SHA-256 hashes in `access_tokens`. None created yet. |
| Owner account | **Not created.** The user creates it themselves after the deploy. |

## Gotchas

- **Supabase free tier allows 2 projects, counted across every org you own or admin.** To make room for this one, **Chalk's project was paused, which takes Chalk's backend offline** (its app can't sync until it is restored, and restoring it means pausing another). Decide before the first deploy whether Chalk is restored.
- **The Supabase CLI crashes (SIGKILL) on this Mac.** Migrations were applied through the Supabase MCP (`apply_migration`). Function deploys need either a working CLI (`supabase functions deploy api --no-verify-jwt --use-api`) or the MCP (`deploy_edge_function`, `verify_jwt: false`, with the full file list including `_shared/**`). Run `deno check` first.
- **Migrations:** `init` and `server` are applied; `tick` is pending. Do not apply `tick` before `api` is deployed: it makes pg_cron call the function every minute.
- Rows are soft-deleted. Server code and queries must filter `deleted_at is null`; the app uses `alive()` or the hooks. The server purges tombstones after 30 days.
- Money columns are `bigint` paise; PostgREST and realtime can return them as strings. `sync.ts` normalises the numeric columns (`NUMERIC` map): add new money columns there.
- The glass `backdrop-filter` values must be written out in full (no CSS variables inside `-webkit-backdrop-filter`). Headless WebKit draws no blur: judge in Chromium.
- A Zustand selector that returns a new array or object loops renders. Use `useTable` and `useMemo`.
- `src/lib/device.ts` still has Chalk's argument-less `haptic()` (the kit's `Switch` and others use it). New code uses `haptic(kind)` from `src/lib/haptics.ts`.
- Plain CSS in `index.css` goes in `@layer base` / `components`, or it beats every Tailwind utility.
- Never create the owner account with test data. The guard allows exactly one account.
- iOS push needs the installed Home Screen app and a permission request inside a tap. Haptics come from a hidden `<input switch>` and may stop working in a future iOS.

## Next steps (in order)

1. **Finish Phase 0:**
   - Land the app shell and the Home + Quick Add prototype; run typecheck, tests, build.
   - Land the `api` skeleton (`deno check`) and the QA harness and fixture; review every file.
   - Replace Chalk leftovers (`routes.tsx`, `Navigation.tsx`, `api/index.ts` header, `scripts/qa/README.md`).
2. **Design hold point.** The owner opens `npm run qa:preview` and approves Home + Quick Add in **light and dark, on iPhone and Mac, with 2 or 3 tint options** (indigo, blue, mint, ink). Check glass in Chromium and, at the end, on the real iPhone. Record the chosen tint in `src/lib/prefs.ts` (default) and `DESIGN.md`. Fix the dark-mode contrast of the chosen `--tint-fill` under white text (see `DESIGN.md`, Tints). Commit the baseline locally.
3. **Backend go-live prerequisites:** deploy `api`, then apply `20261104000200_tick.sql`; decide on Chalk's paused project; create the Vercel project and GitHub repo; the owner creates their account. Push only the reviewed, green, backend-ready state.
4. **Wave 1** (A Quick Add + Activity, B accounts/categories/modes, C Home + budgets), then hold. **Wave 2** (D people and splits, E recurring/bills/loans/goals, F insights and charts), then hold. **Wave 3** (G capture/rules/import, H Claude connector, I trust/notifications/settings), then hold. **Wave 4** integration, accessibility and performance passes, deploy. See `FEATURES_PLAN.md`. After each wave: review every changed file, typecheck, tests, `deno check`, build, visual QA, update this file, stop.
5. Open questions to settle with the owner: which tint; whether to restore Chalk's backend before the first Money Follows deploy; confirm the UPI app URL schemes (GPay, PhonePe, Paytm) on the real device before wave D ships.
