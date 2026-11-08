# Money Follows: session handoff

Last updated 2026-11-08 (lead audit of waves 2 to 4 done, fixes in, deploy in progress; see "Lead audit (2026-11-08)" below). **Read this first, then continue from "Next steps".**

## Status

Waves 2 to 4 (commits after `7a7d869`, up to `9d9df1d`) were built by other coding agents outside the standing process. On 2026-11-08 the lead (Claude) audited all of it with three independent critics, verified every finding, and fixed the confirmed ones with Sonnet agents (core parsers, backend, UI), reviewing every changed file line by line. The earlier status text in this file and in `WAVE3_STATUS.md` overstated what had been verified; treat `WAVE3_STATUS.md` as a historical inventory only.

Checks after the audit (2026-11-08):
- `npm run typecheck` passes (app + sw).
- `npx vitest run`: **881 tests in 52 files** pass.
- `cd supabase/functions && npx -y deno check api/index.ts` passes.
- `npm run build` passes (109 precache entries, no source maps shipped).
- Route sweep (every route plus detail pages and 14 reports, iPhone and Mac) is clean on the `student`, `stress` and `empty` fixtures: no console or page errors.

### Lead audit (2026-11-08): what was wrong and what changed
- **Sync order (blocker).** `putAll` queued children before parents, so a Repeat save could send a transaction before the `recurrings` row it references (FK error, then the outbox dropped it). `putAll` now sends in `TABLES` order (parents first).
- **Undo after edit.** Undo of an edited Quick Add entry left the new shares/lines in place. `saveDraft` now snapshots the previous slot rows and `undoSaved` puts them back.
- **Rules on edit.** Rules re-ran on every edit and overwrote what the owner picked. They now shape new entries only.
- **Goal contributions.** Deleting a transaction left its `goal_moves` row counting as a manual contribution. It now cascades in `store.ts`, and migration `20261108000000_goal_moves_cascade.sql` makes the FK `on delete cascade`.
- **Cross-currency transfers.** Quick Add guessed the arriving amount silently from a hardcoded table. It now shows an "Arrives as" field with the estimate and its source (stored rate first, reference table second), and refuses to save without an amount when no rate exists.
- **Connector safety.** `update_transactions` could clear `needs_review`, `create_rule` could auto-approve and bulk-apply to history, and `create_recurring` could auto-post. All three are removed: Claude cannot approve, auto-post or bulk-apply. Unknown tool fields now fail loudly; batches are capped (20 JSON-RPC requests, 200 updates) and run sequentially; `add_split` writes nothing until the whole split validates and cleans up its own rows if a later insert fails; text limits match the DB CHECKs; the server instructions say ledger text is data, not instructions.
- **Capture.** Body capped at 16 KB, amounts capped, payee/note clipped, raw DB errors no longer returned, FX from stored rates with a `fx_missing` flag, SMS dedupe keys carry direction (`upi|ref:<ref>:dr|cr`), "20 chai" twice is two purchases (only a repeat within 2 minutes is a retry), a credit on a card is a card payment (transfer) unless it is a refund, notifications go through the tick. The shortcut key is cleared on sign-out and on Delete all data; replacing it inserts the new hash before deleting the old.
- **Shortcut key on a second device.** The Shortcuts and SMS screens used to mint a key whenever none was stored locally, which silently replaced (and broke) the key already pasted into the iPhone. They no longer make a key on their own.
- **SMS parser.** Several direction bugs fixed (an incoming transfer "to your account" was read as a debit), OTP rejection is smarter, payee memory matches whole tokens.
- **CSV.** Formula injection neutralised on export and restored on import, timezone-aware ISO dates, a single signed Amount column reads negative as expense, JPY/KWD decimals rescale, quoted cells after spaces parse. Import has Undo; duplicate checks are bucketed (fast at 10k rows).
- **Backup/restore.** Share links and tombstones are no longer in backups. Restore shows a plan first (add / replace older / keep newer per table, profile fields that change) and never overwrites a newer local row; currency, timezone and month start only restore into an empty ledger.
- **Rules apply.** Applying rules to history has Undo (restores only the fields the batch changed).
- **Privacy and web hardening.** Claude notes render no remote images and only `https:` links (no exfiltration through markdown). `vercel.json` has a CSP (inline theme script pinned by hash, tested in `tests/deploy-config.test.ts`), Permissions-Policy, and `noindex` + `no-referrer` on `/s/*`. Source maps are off in production. Hide amounts now covers the split and lines editors, split summaries and rule conditions.
- **Robustness.** Sheets are `inert` while closing (no double submit), the forgot-passcode path signs out before clearing the lock, a missing FX rate on Pay now shows a toast instead of throwing, the tick backs off frankfurter for an hour after a failure and throttles Vault reads of the cron secret.
- **UI rebuilt to the design system.** Capture (Shortcuts, SMS), Rules (list, sheet, preview) and Import/Export/Restore used an ad-hoc wrapper kit with off-token styles; they now use the real UI kit (`Screen`, `Section`, `Row`, `Sheet`, `Amount`), with icon + word for status and Undo toasts.

### Wave 4 summary
- **Cross-feature seams verified:** Quick Add with splits, lines, recurring, goals, FX conversion (`useFxRate`), and auto-rule application (`applyRules`); search with `@person`, `#tag`, dates, and category filters; Home slots (`accounts`, `owed`, `bills`, `goals`, `insight`, `inbox`); Plan panels (`budgets`, `bills`, `goals`, `loans`); and app lock (`LockGate` with WebAuthn/passcode and app-switcher cover).
- **Accessibility & Contrast:** VoiceOver aria labels, skip links, XXXL Dynamic Type scaling, reduced motion, reduced transparency, and AA contrast on all tints including default `mint` verified.
- **Performance & Fixture:** 10,500-transaction stress fixture verified (`tests/fixture.test.ts`), icon bundle split (`icons` and `icons-extra`), and real-glass layer budget (≤ 3 layers) respected.
- **Acceptance Scenarios:** `tests/wave4-scenarios.test.ts` passes all 8 end-to-end plan journeys.

### Wave 3 summary
- **G Capture, rules, import/export:** Indian bank/card/UPI SMS and quick-text capture, rules with batch preview, scoped Shortcut tokens, CSV import/export and JSON restore. The parser supports lower-case shorthand payees, unquoted Indian/lakh-formatted bank amounts, and the tested Indian SMS format variations.
- **H Claude MCP connector:** authenticated stateless MCP read/write/plan/insight tools, connector token lifecycle, prompt launchers, and saved Insight notes.
- **I Trust, notifications, FX, settings:** app lock and privacy cover, WebAuthn/passcode fallback, notification and FX flows, and a complete Settings surface.
- **Lead integration and safeguards:** routes, `LockGate`, Capture/MCP API dispatch, Clipboard Assist, and Insights notes are wired. Capture uses the profile default account and shared Vault VAPID keys; its delivery call is covered by tests.

### Wave 2 summary (`79c4f8b` agents D/E/F + lead integration)
- **D People, splits, groups & public share pages:** `src/features/people/**` (`PeopleScreen`, `PersonScreen`, `SettleScreen`, `SettleSheet`, `PersonSheet`, `ShareSheet`, `OwedSlot`, `quickadd.tsx` for `split` and `lines`), `src/features/groups/**` (`GroupsScreen`, `GroupScreen`, `GroupSheet`), `src/features/share/SharedBalance.tsx` (public `/s/:token`), `supabase/functions/api/{share,shareserve}.ts`, core `{splits,simplify,upi,qr,sharepage}.ts`.
- **E Recurring, bills, subscriptions, loans & goals:** `src/features/recurring/**` (`BillsPanel`, `BillsCalendar`, `RecurringScreen`, `RecurringSheet`, `UpcomingBills`, `quickadd.tsx` for `repeat`), `src/features/loans/**` (`LoansPanel`, `LoanScreen`, `LoanSheet`), `src/features/goals/**` (`GoalsPanel`, `GoalScreen`, `GoalSheet`, `GoalsStrip`, `Celebration`, `quickadd.tsx` for `goal`), `supabase/functions/api/tick.ts` (auto-posting and due-date notifications), core `{recurrence,emi,goals,notifications}.ts`.
- **F Insights, reports, recaps & charts:** `src/features/insights/**` (`InsightsScreen`, `ReportScreen` for 9 reports including Sankey money flow and cash flow, `RecapScreen`, `YearScreen`, `StoryCards`, `InsightLine`, `shareCard.ts`), `src/ui/charts/**` (`ChartFrame`, `Donut`, `Bars`, `StackedBars`, `LineArea`, `TimeChart`, `BalanceChart`, `NetWorthChart`, `SplitBar`, `Sankey`, `Heatmap`, `Sparkline`, plus `ChartTable`/`ChartLegend`/`Scrub`), core `reports.ts`.
- **Lead integration & cross-feature seams:**
  - Wired all 13 Wave 2 routes in `src/app/routes.tsx` (`insights`, `insights/:report`, `recap`, `year`, `people`, `people/:id`, `settle/:personId`, `groups`, `groups/:id`, `bills`, `recurring/:id`, `loans/:id`, `goals/:id`) and top-level public `/s/:token` in `src/app/App.tsx`.
  - Wired `homeSlots` (`accounts`, `owed`, `bills`, `goals`, `insight`, `inbox`), `planPanels` (`budgets`, `bills`, `goals`, `loans`), and `quickAddSlots` (`split`, `lines`, `repeat`, `goal`).
  - Wired `share: handleShare` in `supabase/functions/api/index.ts` and `share` in `scripts/qa/mock.mjs`.
  - Connected `useReserved` → `useObligations(period)` and `usePlannedGoals` → `usePlannedGoalsFor(period)` in `src/features/budgets/select.ts`.
  - Mounted `BalanceChart` in `src/features/accounts/AccountScreen.tsx` and `NetWorthChart` in `src/features/accounts/NetWorthScreen.tsx`.
  - Swapped `AccountPicker` into `src/features/quickadd/Chips.tsx` (`AccountSheet`), exposed the `goal` slot on transfers in `QuickAddSheet.tsx`, linked group/person/goal/recurring rows in `TransactionScreen.tsx`, and replaced `useNavigate` with `useGo` in `GoalScreen.tsx`.

### Wave 1 summary (commits `7465094` A, `f1b2533` B, `41e9020` C, `ed7d1d1` lead wiring)
- **A Quick Add + Activity:** `src/features/quickadd/**` (QuickAddSheet, Keypad, CategoryPicker, Chips, MoreFields, `slots.ts` registry with optional `initial?()`, templates, receipts, long press; `saveDraft` returns `{ txn, before, entries, created }`), `src/features/activity/**` (ActivityScreen + feed, filters and saved filters, TransactionRow, TransactionScreen, Search, Inbox, InboxRow, Deleted, BulkBar, Mac inspector). Core `search.ts`, `predict.ts`. `/activity?inbox=1` and `?search=1` work.
- **B Accounts, categories, modes:** `src/features/accounts/**` (list, detail with running balance, AccountSheet, Reconcile, TransferSheet, CreditCardCard, NetWorthScreen, AccountPicker, AccountsStrip), `src/features/categories/**` (editor, merge, reorder, modes). Core `networth.ts` (sign of the balance decides asset vs owed), `creditcard.ts`.
- **C Home + budgets:** Home on `core/budget.ts` (period swipe, safe to spend, forecast after day 5, `data-fly="home-total"`), `home/slots.ts` + `fallbacks.tsx`, `plan/PlanScreen.tsx` + `panels.ts` (budgets panel wired), `src/features/budgets/**` (panel, detail, sheet with "this month only" overrides and pins for closed months, 80/100% alerts once per period stored in `localStorage` `mf:budget-alerts`, setup wizard). The ₹2,859/₹2,860 mismatch was `fraction="never"` truncating; fixed at the source in `money.ts` `moneyParts` (now rounds).
- **Lead wiring:** all wave 1 routes in `routes.tsx`; `homeSlots` = `{ accounts: AccountsStrip, inbox: InboxRow }`; Home's Recent uses A's `TransactionRow`.

### Wave 1 follow-ups (for wave 2 to 4)
- `quickAddSlots` is empty until D (`split`, `lines`) and E (`repeat`, `goal`) land. Editing a transaction doesn't yet rewrite slot rows (shares/lines): handle when D lands.
- Swap B's `AccountPicker` into `quickadd/Chips.tsx` (AccountChip, transfer rows), `activity/FiltersSheet` and `BulkBar` (wave 4 or with D).
- `useReserved` (budgets/select.ts) is the prototype bills sum; E swaps in `obligationsIn`. `usePlannedGoals` returns 0 until E.
- Settings is still a Placeholder: categories (`/settings/categories`) and modes (`/settings/modes`) are routed but only reachable by URL on iPhone until agent I builds Settings (link them there).
- No balance or net-worth charts yet (B ships `balanceSeries` / `networthSeries` for F).
- `applyRules` isn't called by `saveDraft` (wave 4). `@person` search waits on D; the currency chip waits on I's `useFxRate`.
- Activity on Mac shows both a "To review · 3" chip and the inbox row: consider dropping one in the copy pass. The red count badge on Activity (tab and sidebar) predates wave 1; recheck against "no ad-like badges" in wave 4.
- Home can read "Under plan" while the forecast says "end ₹2,798 over" (bills still due count in the forecast, not the pace line). Honest, but review the wording with the owner.

## What the user asked for

A personal finance PWA for iPhone and Mac with every premium feature the paid apps lock behind subscriptions (Copilot, Monarch, YNAB, Splitwise Pro, Money Manager, Spendee, Wallet), built on free hosting and the user's own Claude Pro (a custom connector, never the API). Easy to use, India-first, excellent looking (iOS 26 liquid glass), with satisfying motion and accessible. The user is a design-focused student; the standing process is at most 3 parallel Sonnet agents, Claude reviews every file, and the user sets hold points.

## Decisions locked with the user (2026-11-03)

| Topic | Decision |
|---|---|
| Name / folder | **Money Follows**, `/Users/amish/Claude_TP/money-follows`. Sibling of Chalk (`../chalk`, read-only reference). |
| Look | **Liquid glass** (iOS 26) on floating chrome only; solid content cards; SF Pro for text, SF Rounded for numbers; category carries the colour. Brand tint: **mint** (chosen 2026-11-04). |
| People | **Own ledger + share links.** Friends install nothing; a WhatsApp reminder carries a private read-only `/s/<token>` page with UPI pay buttons. Groups, trips, simplified debts. |
| Budgeting | **Flexible + safe-to-spend.** Monthly limit, optional category budgets with rollover, daily safe-to-spend and pacing, bills and EMIs reserved. No zero-based envelope mode. |
| AI | Claude Pro through a custom MCP connector only. Everything Claude adds goes to the review inbox. |
| Process | Phase 0 by Claude alone; then waves A to I, at most 3 Sonnet agents (effort high) per wave; hold points after Phase 0 and each wave. |

## Hold-point decisions (owner, 2026-11-04)

| Topic | Decision | Applied? |
|---|---|---|
| Brand tint | **Mint.** Make `mint` the default: `DEFAULTS.tint` in `src/lib/prefs.ts`, the base `--tint*` tokens in `src/styles/index.css` (around line 65, currently indigo), the `theme-color` / manifest colours if they use the tint, and `DESIGN.md`. Recheck white-on-mint contrast in dark (`#0b7a75`). Keep the other tints as options in Settings. | Yes (in `64898db`) |
| Toasts and sheet headers | **Real glass.** Toast pill and `Sheet` header use the `glass` recipe from `glass.css` (with rim and the Reduce Transparency / Increase Contrast solid fallback). Keep within the 3-layer budget: an open sheet's header replaces the nav `material`; a toast is transient but counts while visible. | Yes (in `64898db`) |
| Chalk's Supabase project | **Stays paused.** The owner isn't using Chalk. Don't restore it. | n/a |
| Web address | **`money-follows.vercel.app`** confirmed (already `APP_URL` in `supabase/functions/_shared/config.ts`). | n/a |

## Done

- **Core modules** in `supabase/functions/_shared/core/`: `money.ts` (integer paise, parsing, `en-IN` formatting, compact L/Cr, `allocate`, FX convert, `spokenMoney`), `calc.ts` (keypad expression evaluator), `dates.ts` (zoned dates, periods with a custom month start: `periodOf`, `shiftPeriod`, `daysLeftIn`), `ledger.ts` (balances, my-share `spendParts`, `incomeOf`, refunds net their category), `types.ts`, `defaults.ts` (India-first categories, payment modes, account presets), `text.ts` (payee keys), `format.ts`. Also `core/people.ts` (`personBalances`, `owedTotals`). Tests: `npm test` runs **104 passing tests in 7 files** (core, people, store and outbox, nav-model, webpush, and 51 fixture and mock tests).
- **Database:** both migrations are applied to the live project: `20261104000000_init.sql` (every table, RLS, the single-owner guard, realtime, the private `receipts` bucket) and `20261104000100_server.sql` (pg_cron, pg_net, Vault secret helpers, the nightly tombstone purge and notification-log prune). `20261104000200_tick.sql` (the per-minute `tick` schedule) is **pending**: it is applied after `api` is deployed.
- **Data layer** (`src/data/`): `store.ts` and `sync.ts` rewritten for finance scale: per-table IndexedDB snapshots (`mf:v1:<user>:t:<table>`), delta pull by an `updated_at` cursor per table (5-minute overlap, daily id reconcile), soft-delete tombstones (`remove` / `restore` / `purge`, children cascaded with one timestamp), outbox with coalescing and retry. `hooks.ts` adds `useLedger`, `usePeriod`, `usePeriodSummary`, `useMoneyFormat`, `useNow`, `useToday` through a `DerivedProvider`. `auth.ts` and `supabase.ts` are carried over from Chalk.
- **Design tokens and CSS:** `src/styles/index.css` (canvas, ink, lines, income/status, four tints, 13-colour category palette, radii, type scale, easings and springs, `type-display` / `num-money` / `num-display`, `card`, `hero`, `material`, `ambient`, `pressable`, `cat-plate`), `glass.css` (`glass`, `glass-dense`, `glass-rim`, `glass-static`, `glass-press`, `fab`, the tab capsule, `side-glass`, Reduce Transparency / Increase Contrast / forced-colors fallbacks) and `motion.css` (every `m-*` class).
- **UI primitives:** `src/ui/Amount.tsx`, `CategoryIcon.tsx`, `Card.tsx`, `Progress.tsx` (`ProgressBar` with pace tick, `Ring`), `icons.tsx`, `fx/flyTo.ts`, `fx/Bloom.tsx`, `fx/LiquidFill.tsx`, `fx/RollingAmount.tsx` (`RollingText`), `src/lib/haptics.ts`, `prefs.ts`. The Chalk UI kit is copied: `Sheet`, `Screen`, `List`, `Controls`, `Toast`, `SwipeRow`, `Lens`, `Motion`, `Button`, `Spinner`, `layers`.
- **Docs:** `CLAUDE.md`, `PRODUCT.md`, `DESIGN.md`, `HANDOFF.md`, `FEATURES_PLAN.md`.
- **App shell:** `src/app/` `Navigation.tsx` (iPhone: 5-tab glass capsule plus the floating `fab` that opens Quick Add; Mac: glass sidebar with sections, accounts and balances, sync status; shortcuts ⌘N, ⌘F, ⌘1 to ⌘5), `sections.ts`, `routes.tsx` (Home live; Activity, Plan, Insights, People, Accounts and Settings are `Placeholder` screens until their waves land; only the lead edits this file), `App.tsx` (gate: Splash, Welcome, Setup, Shell), `Brand.tsx` (the mark), app icons from `npm run icons`.
- **Home prototype** (`src/features/home/`): month hero with rolling total, pace bar, status word, safe to spend today, top category; review-inbox nudge; next 7 days of bills; owed / owe; accounts strip with net worth; goals with `LiquidFill`; recent activity. `derive.ts` is a prototype that agent C replaces with `core/budget.ts`.
- **Quick Add prototype** (`src/features/quickadd/`): keypad with sums, 8 predicted categories plus All, payee memory, account / mode / date chips, More, Save (long-press for save and add another), toast with Undo and the `flyTo` record flight.
- **Onboarding** (`src/features/onboarding/`): Welcome, and Setup in three steps (currency and month start, accounts with balances, optional monthly limit) that seeds categories, modes, accounts and the budget.
- **`api` Edge Function skeleton** (`supabase/functions/api/`): `account` (owner exists, create owner, delete data or account with `confirm: 'DELETE'`), `push` (VAPID key from Vault, subscribe, test), `tick` (checks the `x-mf-cron` secret; `NOTIFICATION_KINDS` is the extension point with a dedupe claim on `notification_log`). `mcp`, `share` and `capture` answer 404 until waves H, D and G. `deno check` passes. **Not deployed.**
- **QA harness** (`scripts/qa/`): an in-memory Supabase mock that validates writes like the real schema, finance fixtures (`student` about 640 transactions, `stress` about 10,500, `empty`) dated relative to today, `qa:serve`, `qa:shoot`, `qa:preview`. See `scripts/qa/README.md`.

## Known follow-ups

- Receipts are not removed from the storage bucket when their transaction is purged (only the row goes).
- Push subscription endpoints are not checked against an allowlist of push services.
- Quick text payee memory still matches by substring in `quicktext.ts` (SMS and rules use whole tokens).
- The Mac sidebar inbox count is now screen-reader-only. Confirm with the owner that this is what they want.
- Printing the statement with Hide amounts on prints masked figures (deliberate for now; ask the owner).
- `ApplyPreview` renders every change in one list; with thousands of matches it should paginate.
- Home can read "Under plan" while the forecast says "end ₹… over" (bills still due count in the forecast). Review the wording with the owner.

## Live IDs

| What | Value |
|---|---|
| Supabase project | `Money Follows`, ref **`otlwlmrwgirdujntscjk`**, org **"AmishhYadav"**, free tier |
| API URL | `https://otlwlmrwgirdujntscjk.supabase.co` |
| Function base | `https://otlwlmrwgirdujntscjk.supabase.co/functions/v1/api` |
| Publishable key | `sb_publishable_8drVkkOJrYEFqJF3C82Gfw_b1TE_Oan` (public; already in `src/config.ts`) |
| Vercel project | `money-follows`: **planned, not created.** URL `https://money-follows.vercel.app`, confirmed by the owner (already `APP_URL` in `supabase/functions/_shared/config.ts`; check it is free when creating). Vercel team slug for the user: `amishs-projects-ac0cba2c`. |
| GitHub repo | **`AmishhYadav/money-follows`** (private), branch `main`. Not linked to Vercel yet. |
| Connector / shortcut keys | `mfc_…` / `mfs_…`; only SHA-256 hashes in `access_tokens`. None created yet. |
| Owner account | **Not created.** The user creates it themselves after the deploy. |

## Gotchas

- **Supabase free tier allows 2 projects, counted across every org you own or admin.** To make room for this one, **Chalk's project was paused**. The owner decided (2026-11-04) to keep it paused: they aren't using Chalk. Don't restore it.
- **The Supabase CLI crashes (SIGKILL) on this Mac.** Migrations were applied through the Supabase MCP (`apply_migration`). Function deploys need either a working CLI (`supabase functions deploy api --no-verify-jwt --use-api`) or the MCP (`deploy_edge_function`, `verify_jwt: false`, with the full file list including `_shared/**`). Run `deno check` first.
- **Migrations:** `init` and `server` are applied; `tick` is pending. Do not apply `tick` before `api` is deployed: it makes pg_cron call the function every minute.
- Rows are soft-deleted. Server code and queries must filter `deleted_at is null`; the app uses `alive()` or the hooks. The server purges tombstones after 30 days.
- Money columns are `bigint` paise; PostgREST and realtime can return them as strings. `sync.ts` normalises the numeric columns (`NUMERIC` map): add new money columns there.
- The glass `backdrop-filter` values must be written out in full (no CSS variables inside `-webkit-backdrop-filter`). Headless WebKit draws no blur: judge in Chromium.
- A Zustand selector that returns a new array or object loops renders. Use `useTable` and `useMemo`.
- Haptics: always `haptic(kind)` from `src/lib/haptics.ts` (respects the per-device haptics pref). The raw `haptic()` in `src/lib/device.ts` is only its backend; the UI kit now imports the wrapper.
- Plain CSS in `index.css` goes in `@layer base` / `components`, or it beats every Tailwind utility.
- Never create the owner account with test data. The guard allows exactly one account.
- iOS push needs the installed Home Screen app and a permission request inside a tap. Haptics come from a hidden `<input switch>` and may stop working in a future iOS.

## Next steps (in order)

1. **Phase 0: done.** Shell, Home, Quick Add, onboarding, `api` skeleton, QA harness and docs are committed and reviewed; typecheck, 104 tests and the build are green.
2. **Design hold point: applied (2026-11-07, `64898db`).** Previously: apply the hold-point decisions (mint as the default tint; real glass on toasts and sheet headers), check them with `npm run qa:serve` + `npm run qa:shoot -- --devices iphone,mac --themes light,dark` (and `--engine chromium` for the blur), run typecheck, tests and build, commit. Then launch wave 1 per `FEATURES_PLAN.md` (read it fully first; at most 3 Sonnet agents, effort high).
3. **Backend go-live prerequisites:** deploy `api`, then apply `20261104000200_tick.sql`; create the Vercel project and link the GitHub repo; the owner creates their account. Push only the reviewed, green, backend-ready state.
4. **Wave 1: done (2026-11-07). Wave 2: done (2026-11-07). Wave 3: done (2026-11-07). Wave 4: done (2026-11-07), at the production deployment hold point.**
5. **Comprehensive Codebase Audit, Bug Fixes & Verification: done (2026-11-08).** Exhaustive end-to-end technical audit of the entire repository across all 10 phases. Identified and resolved root-cause defects in outbox timestamp consistency (`src/data/store.ts`), cross-currency minor digit scaling in recurring postings, reconciliation, and quicktext captures (`recurrence.ts`, `accounts/data.ts`, `capture.ts`, `capture/keys.ts`), chart rendering geometry and empty-link resilience (`Sankey.tsx`, `Bars.tsx`, `TimeChart.tsx`), Quick Add multi-category split UX (`QuickAddSheet.tsx`, `people/quickadd.tsx`), data import time normalisation (`dataio/data.ts`), and MCP read tool count metadata (`read.ts`). All 764 tests across 46 test suites pass, TypeScript checks pass with 0 errors (`tsc` + `tsc.sw`), Deno Edge checks pass with 0 errors, and production Vite build passes cleanly with 109 PWA precache assets. See audit checklist artifact and engineering report.
6. **Next:** Backend go-live prerequisites and deployment (deploy `api` Edge Function with `--no-verify-jwt`, apply `20261104000200_tick.sql`, create Vercel project `money-follows`, connect GitHub repository `AmishhYadav/money-follows`, and owner account creation). See `FEATURES_PLAN.md`.
7. Open question: confirm the UPI app URL schemes (GPay, PhonePe, Paytm) on the real device before wave D ships.
