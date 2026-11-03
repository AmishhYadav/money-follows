# Money Follows: building the features

Written 2026-11-04 by Claude (session 1). The plan is `~/.claude/plans/i-want-to-start-cozy-wilkinson.md` (sections 2 and 5). The process is the user's standing rule: **at most 3 Sonnet subagents at a time, effort high, the lead (Claude) reviews every line, and the build stops at the user's hold points.**

**Status: Phase 0 is done and the design hold-point decisions are made (2026-11-04: mint tint, glass toasts and sheet headers). Next session applies them, then launches wave 1.** HANDOFF.md holds the live status.

## Waves and hold points

| Wave | Agents | Feature | Hold point after |
|---|---|---|---|
| Phase 0 | lead only | Docs, design system, core, Supabase, data layer, app shell, Home + Quick Add prototype, QA harness | **Design sign-off**: the owner approves Home and Quick Add in `qa:preview`, light and dark, iPhone and Mac, with 2 or 3 tint options |
| 1 | A, B, C | Quick Add + Activity · Accounts, categories, modes · Home + budgets | Yes: lead review, QA, user check |
| 2 | D, E, F | People and splits · Recurring, bills, loans, goals · Insights and charts | Yes |
| 3 | G, H, I | Capture, rules, import/export · Claude connector · Trust, notifications, settings | Yes |
| 4 | lead (plus up to 3 agents if needed) | Integration, accessibility pass, performance pass, copy, deploy, device checks | Before the first deploy |

How to run a wave: spawn three agents with `model: "sonnet"` and effort high; each prompt is the **Shared brief** below plus that agent's brief plus its scratch folder (`<scratchpad>/<area>/`, for QA scripts and screenshots, never inside the repo). Start the QA server first (`npm run qa:serve` in the background; agents must not start or stop it). When the wave lands: review every changed file line by line, fix bugs, then run `npm run typecheck`, `npm test`, `cd supabase/functions && npx -y deno check api/index.ts`, `npm run build` and visual QA, update HANDOFF.md, commit locally and **stop**. Push only the integrated, green state with the backend live first (pushing `main` deploys production).

Between waves the lead does the wiring agents are not allowed to do: route registration in `src/app/routes.tsx`, slot registries, `core` exports needed across areas, migrations, and `api/index.ts` routes.

## Shared brief (prepend to every agent prompt)

# Working on Money Follows (read fully before starting)

Money Follows is a personal finance PWA (iPhone Home Screen + Mac) at `/Users/amish/Claude_TP/money-follows`: expenses, income, transfers, accounts, budgets, bills, goals, people (IOUs, splits, groups) and insights, with Claude connected through a custom MCP connector (never the Claude API). One owner, India (Asia/Kolkata), ₹. The owner is a design-focused student who wants it easy first, honest with numbers, calm, and beautiful (iOS 26 liquid glass). It hates ad-like badges, streak flames, guilt copy, cluttered dashboards and red for ordinary spending.

You are one of up to three agents building features in parallel. The lead already laid the foundation (tokens, glass and motion CSS, UI primitives, core money modules, the store and sync, the app shell) and will review every line you write, then integrate. Build your area completely, to a shippable standard.

## Read first
1. `CLAUDE.md`, `PRODUCT.md`, **`DESIGN.md`** (the visual system: tokens, glass rules, `<Amount>`, motion catalogue; read all of it before any UI), and in `HANDOFF.md` the "Gotchas".
2. Types and schema: `supabase/functions/_shared/core/types.ts` (row shapes) and `supabase/migrations/20261104000000_init.sql` (final; do not change). Existing core: `money.ts`, `calc.ts`, `dates.ts`, `ledger.ts`, `defaults.ts`, `text.ts`, `format.ts`, `people.ts`.
3. Data and hooks: `src/data/store.ts`, `hooks.ts`, `sync.ts` (read, do not edit).
4. The UI kit and patterns: `src/ui/{Amount,CategoryIcon,Card,Progress,Sheet,Screen,List,Controls,Toast,SwipeRow,Lens,Motion,Button,icons}.tsx`, `src/ui/fx/*`, `src/lib/{haptics,prefs,nav,device,platform,theme}.ts`, `src/app/sections.ts` and the finished Home and Quick Add in `src/features/home/` and `src/features/quickadd/`. Match their structure and idiom.

## Stack and conventions
- React 19.3, Vite 8, TypeScript 5.9, Tailwind 4.3, Zustand 5, idb-keyval, react-router 7, Phosphor icons, `motion` 12 for drag gestures only, `d3-scale` / `d3-shape` / `d3-sankey` for chart geometry. npm. **No new dependencies.** There is no ESLint: no `eslint-disable` comments. Short comments that say why.
- Aliases: `@/…` is `src/…`; `@core/…` is `supabase/functions/_shared/core/…`.
- Navigation: `useGo()` to push, `useBack(fallback)` to go back, never `navigate(-1)`. Screens use `Screen` (large title on roots, inline title on detail with `back` / `backTo`). Sections are defined in `src/app/sections.ts`: a screen pushed from a tab stays in that tab.
- Layout works from 375px (iPhone SE) to a 1440px Mac window (sidebar from 1024px; `useIsDesktop()`), light and dark, Dynamic Type 15 to 23px.

## File ownership (strict)
- Edit only the files and folders listed under "You own". You may create new files inside your own folders. Other agents are editing other files at the same moment.
- **Never edit (lead only):** `src/ui/**` (except `src/ui/charts/**`, owned by F), `src/styles/**`, `src/data/**`, `src/lib/**`, `src/app/**` (including `routes.tsx` and `sections.ts`), `src/main.tsx`, `src/sw.ts`, `src/config.ts`, `index.html`, `public/**`, `package.json`, lockfile, `vite.config.ts`, `vitest.config.ts`, `tsconfig*.json`, `vercel.json`; core files you don't own (`types.ts`, `money.ts`, `calc.ts`, `dates.ts`, `ledger.ts`, `defaults.ts`, `text.ts`, `format.ts`); `supabase/migrations/**`; `supabase/functions/_shared/{server,webpush,config}.ts`, `api/index.ts`, `api/toolkit.ts`; the slot registries (`src/features/quickadd/slots.ts` entries, `src/features/home/slots.ts`, `src/features/plan/panels.ts`: their *host* creates the file and the types, the lead fills the entries); `scripts/qa/{harness,fixture,shoot,preview,vite.qa.config}`; `CLAUDE.md`, `PRODUCT.md`, `DESIGN.md`, `HANDOFF.md`, `FEATURES_PLAN.md`; and everything in `../chalk`.
- If a file outside your list needs a change (a type, a store table, a route, a hook, a token, a migration), do not touch it. Put the exact change you need in your final report (file, symbol, the code) and the lead will make it.
- **Routes:** you do not edit `routes.tsx`. Build screens as exported components in your feature folders and list in your report each route as `path -> module -> export` (the paths in your brief are the agreed ones).

## Core first: finance math lives in `_shared/core`
- Any calculation that touches money, dates, periods, balances, splits, budgets, schedules or reports goes in a **pure core module you own** (dependency-free, explicit `.ts` import paths, integer paise, no `Date.now()` or `Math.random()` inside: pass `today` / `now` in) with a Vitest file `tests/core-<module>.test.ts`. Screens and the Edge Function call core; they never re-derive totals.
- Money is `Minor` (integer paise). Never floats. Parse with `parseAmount`, split with `allocate` / `splitEven`, convert with `convert`, round with `roundMinor` only at display or FX. Totals must reconcile with `ledger.ts`: balance = opening + movements; spending = my share; refunds net their category; transfers, adjustments and settlements are never spending.
- Periods come from `periodOf` / `shiftPeriod` with the profile's `month_start_day` (`usePeriod()`); dates are `YYYY-MM-DD`, times `HH:MM`, instants ISO strings; "now" comes from `useNow()` / `useToday()`.

## Data layer and selectors
- Local-first store. Write only with `put`, `putAll`, `putMany`, `patch`, `remove`, `restore`, `purge`, `patchProfile` from `@/data/store`, through your feature's `data.ts` helpers. New rows start from `rowBase()` (id, `user_id`, `deleted_at: null`) and fill **every** column of the row type. Several rows that belong together (a transaction and its shares) go in one `putAll`.
- Deletes are soft: `remove(table, id)` returns the timestamp; the Undo toast calls `restore(table, id)`. `purge` is only for Recently deleted.
- Zustand selectors must not return new arrays or objects. Select the table (`useTable('goals')`) and derive with `useMemo`. Shared derived data comes from `useLedger()`, `usePeriod()`, `usePeriodSummary()`, `useCategories()`, `useAccounts()`, `useCategoryMap()`, `usePeople()`, `useGoals()`, `useModes()`. Do not rebuild the ledger in your screen.
- Read only live rows (`!row.deleted_at`; `alive()`), except in Recently deleted.

## Money, design and accessibility
- Every money value is `<Amount>` (`kind`, `size`, `roll`, `compact`, `context`); plain text uses `useMoneyText()`. Never format a number by hand, never `toLocaleString` for money.
- Follow `DESIGN.md`: category colour via `data-c` and `<CategoryIcon>`; income green with "+", expenses in ink, transfers muted; status as icon + word; glass only on floating chrome (at most 3 real-glass layers), `glass-static` for repeated elements, solid `card` / `hero` for content; one hero card and one primary action per view; sentence-case plain copy with real numbers.
- Motion: `transform` and `opacity` only, `m-*` classes or the Web Animations API, `motion` only for drag. Every animation has a Reduce Motion path. Celebrations only for real milestones. Feedback after every action: a toast with Undo, a row wash, a number that rolls.
- Haptics: `haptic('tick' | 'success' | 'warning')` from `@/lib/haptics`, always as an extra.
- Accessibility (a checklist, see DESIGN.md): AA contrast, Dynamic Type up to XXXL, VoiceOver labels on amounts and rows ("minus 240 rupees, Food, today"), chart summary plus table, never colour alone, 44pt targets, Hide amounts masks everywhere (including toasts and chart labels), full keyboard support on Mac, Reduce Motion / Reduce Transparency / Increase Contrast honoured.
- Inputs that write straight to the store use `CommitInput` (save on blur or Return). `FieldRow` renders a `<label>`: exactly one control inside it.

## Server side (Edge Function, Deno)
- One function `api` (`verify_jwt=false`), routed by path in `api/index.ts` (lead-owned). Your handler files are listed in your brief. Import shared code with explicit `.ts` paths from `../_shared/…`.
- The service-role client bypasses RLS: **every query is scoped by `.eq('user_id', ctx.userId)`** and every insert sets `user_id`. Filter `deleted_at is null` on reads. Write money as integer paise. Anything the server creates from outside input (SMS, Claude, import) sets `needs_review: true` and a `source`, and uses a `dedupe_key`.
- Type-check: `cd /Users/amish/Claude_TP/money-follows/supabase/functions && npx -y deno check api/index.ts`. Do not deploy.

## Checking your work
- Typecheck: `cd /Users/amish/Claude_TP/money-follows && npx tsc -p tsconfig.json 2>&1 | grep -E '<your folders and files>'`. Other agents' half-finished files may show errors: ignore those, fix all of yours. **Do not run `npm run build`** (parallel builds clash on `dist/`; the lead builds).
- Tests: `npx vitest run tests/<yours>.test.ts` (also run the full `npm test` once at the end; it must pass).
- Visual QA is mandatory. A QA dev server is already running at `http://localhost:5199` against a mock backend (it never touches Supabase). Do not start, stop or restart it and don't run `npm run qa:serve`. Read `scripts/qa/README.md`, then script Playwright with `scripts/qa/harness.mjs` (`open`, `shot`, `closeBrowser`; `{ scale: 'css' }` for smaller images). Screenshot every screen and state you built on `iphone` light and dark, `mac`, and the main screen at `textSize: 21`; also Reduce Motion where you added motion. Read the images and fix what looks wrong (alignment, truncation, spacing, contrast, empty states). Check `s.errors` is empty. **Judge glass blur in Chromium (`engine: 'chromium'`); WebKit headless draws no blur.** Keep QA scripts and screenshots in your scratch folder.
- If your area needs fixture rows to look real, add them in `scripts/qa/seed/<area>.mjs` if the fixture supports per-area seeds (see the README); otherwise list the rows you need in your report.
- Git is read-only for you: `git diff` and `git status` are fine; no commit, stash, checkout or reset.

## Safety rules (from CLAUDE.md "Never")
- Never create accounts, never sign in with test credentials, never call the real Supabase project.
- Never put secrets in code, chat or the repo.
- Never delete or overwrite user data in bulk (connector, import, rules, Delete all data) without a preview and explicit confirmation.
- Never apply migrations, deploy, commit or push.
- Never use floats for money, `navigate(-1)`, red for ordinary spending, or more than three real-glass layers on a screen. Never edit `../chalk`.

## Final report (under 450 words)
Files changed; what you built (screens, states, core functions, tools); the route list (`path -> module -> export`); decisions and assumptions; the exact changes you need in files you don't own; tests run and results; known gaps or rough edges. Don't paste code.

---

## Contracts between agents

These are the agreed seams. A host creates the typed registry in wave N; providers build their component in a later wave; the **lead** wires registries and routes.

### Quick Add slots (host A; providers D, E)
Quick Add already exists as a prototype: `openQuickAdd(prefill)` and `QuickAddPrefill` in `src/features/quickadd/store.ts`, `Draft` and `saveDraft` in `data.ts`. A extends them and creates `src/features/quickadd/slots.ts`:

```ts
export interface QuickAddSlot<V> {
  Field: ComponentType<{ draft: Draft; amount: Minor; value: V | null; onChange: (v: V | null) => void }>;
  patchTxn?: (value: V, txn: Transaction) => Partial<Transaction>;      // my_share, paid_by_person_id, group_id, goal_id
  rows?: (value: V, txn: Transaction) => Entries;                       // shares, transaction_lines, a recurring row, a goal move
  validate?: (value: V, draft: Draft) => string | null;                 // blocks Save with a message
}
export const quickAddSlots: Partial<Record<'split' | 'lines' | 'repeat' | 'goal', QuickAddSlot<unknown>>>;
```

`saveDraft` calls the filled slots and writes the transaction and every slot's `rows` in **one `putAll`**. Slots show under "More" (split inline once filled). A slot with no entry is simply not rendered. Providers: **D** `split` and `lines` (`src/features/people/quickadd.tsx`); **E** `repeat` and `goal` (`src/features/recurring/quickadd.tsx`, `src/features/goals/quickadd.tsx`). The `tags`, `receipt`, `exclude` and `status` fields are A's own.

### Home slots (host C; providers B, D, E, F)
`src/features/home/slots.ts` (C creates): `homeSlots: Partial<Record<'accounts' | 'owed' | 'bills' | 'goals' | 'insight' | 'inbox', ComponentType>>`. Each provider component takes no props and reads its own hooks; it renders `null` when it has nothing to show. Home places them; the order is C's. Providers: B `accounts` (strip with net worth), D `owed`, E `bills` (next 7 days) and `goals`, F `insight`, A `inbox` (badge/row) and `recent` (Home renders A's `TransactionRow` directly).

### Plan panels (host C; providers E)
`src/features/plan/PlanScreen.tsx` (C) is the `/plan` root with a segmented control Budgets · Bills & subscriptions · Goals · Loans. `src/features/plan/panels.ts` (C creates): `planPanels: Partial<Record<'budgets' | 'bills' | 'goals' | 'loans', ComponentType>>`. C provides `budgets`; E provides `bills`, `goals`, `loans`. A segment with no panel yet is hidden.

### Shared components
- A exports `TransactionRow`, `CategoryPicker`, `AccountChip`/`ModeChip`/`DateChip` (`src/features/activity/`, `src/features/quickadd/`) for reuse by Home, People and Insights drill-downs.
- D exports `PersonPicker` and `PersonAvatar` (`src/features/people/`) for A's payee/"@person" search and E's lend/borrow.
- B exports `AccountPicker` (used by A's chip sheet, D's settle-up, E's recurring and goals).
- F exports `ui/charts/*`; others import charts from there, never draw their own.

### Core seams
- `budget.ts` (C) takes plain numbers for what other areas own: `safeToSpend({ limit, spent, reserved, plannedGoals, daysLeft })`, where `reserved` (bills, EMIs still due this period) comes from E's `recurrence.ts` (`obligationsIn(recurrings, period, fromDate)`) and `plannedGoals` from E's `goals.ts`. Until E lands, callers pass 0.
- `people.ts` (exists, written by the lead for Home: `personBalances`, `owedTotals`) belongs to D from wave 2; keep those two signatures and add to the module.
- `reports.ts` (F) builds on `ledger.ts` (`spendParts`, `incomeOf`) and `networth.ts` (B); it is also what H's MCP tools call.
- `notifications.ts` (E creates in wave 2: due-date rules for bills, trials, goals and IOUs, and the dedupe-key scheme `<kind>:<entity id>:<date or threshold>` used as `notification_log.key`; I extends it in wave 3 with budgets, low balance, card due, nudges and digests).
- `rules.ts` (G) exposes `applyRules(rules, txnLike)` and `payee` memory helpers; A's `saveDraft` and the server's capture path both call it (wired in wave 4).
- Inbox: anything with `needs_review: true` (SMS, Claude, imports, recurring auto-post when asked) shows in A's inbox at `/inbox`.

### Route namespace
`src/app/sections.ts` already claims these prefixes; agents use paths inside them. The lead registers every route.

| Section | Prefixes |
|---|---|
| Home | `/` |
| Activity | `/activity`, `/txn`, `/search`, `/inbox`, `/deleted` |
| Plan | `/plan`, `/budgets`, `/bills`, `/goals`, `/loans`, `/recurring` |
| Insights | `/insights`, `/recap`, `/year` |
| People | `/people`, `/groups`, `/settle` |
| Accounts (Mac sidebar; opens from Home on iPhone) | `/accounts`, `/networth` |
| Settings | `/settings/*` |
| Public, outside the shell | `/s/:token` |

---

## Agent briefs

File names marked "planned" are the agreed ones; create them. Paths in your brief that do not exist yet are yours to create.

### A · Quick Add + Activity (wave 1)

**Scope.** The most-used surface and the transaction list. Quick Add: the keypad sheet with type control, large amount, calculator keypad (`120+45`, `×`, `÷`), 8 predicted categories plus "All", account/mode/date chips (Today, Yesterday, pick), payee and note, "More" (tags, receipt, exclude, status, and the slots), favourites row of templates, long-press Save for "Save & add another", remembered account and mode. The **record flight** on Save. Activity: day-grouped list with day totals, search with `>500` `#trip` `@rahul` `upi`, filters and saved filters, transaction detail and edit, swipe (delete, duplicate), long-press context menu, multi-select bulk edit (category, tags, account, delete), review inbox, Recently deleted, receipt photos (compressed to ≤300KB on the client, private `receipts` bucket).

**You own.**
- `src/features/quickadd/**` (extend `store.ts`, `data.ts`; add `QuickAddSheet.tsx`, `Keypad.tsx`, `CategoryPicker.tsx`, `slots.ts`, `templates.ts`, `receipts.ts`)
- `src/features/activity/**` (`ActivityScreen.tsx`, `TransactionRow.tsx`, `TransactionScreen.tsx`, `SearchScreen.tsx`, `InboxScreen.tsx`, `DeletedScreen.tsx`, `BulkBar.tsx`, `data.ts`)
- `supabase/functions/_shared/core/search.ts`, `supabase/functions/_shared/core/predict.ts`
- `tests/core-search.test.ts`, `tests/core-predict.test.ts`, `tests/activity.test.ts`, `tests/quickadd.test.ts`

**Contracts.** Creates `slots.ts` (see Contracts); Home slots `inbox`/`recent`; exports `TransactionRow`, `CategoryPicker`, chips. Opens through `openQuickAdd(prefill)`; `prefill.editId` edits. Routes: `/activity` (Mac sidebar root), `/txn/:id` (on wide windows an inspector, solid), `/search`, `/inbox`, `/deleted`. `flyTo` destinations: `data-fly` names `home-total` (the Home hero amount, C adds the attribute from this contract) and `tab-activity` (lead adds to the capsule); both are listed in your report. Predictions: `suggestCategories({ payeeKey, hour, weekday, history, payees })` ranks by payee memory, then time of day and weekday, then global frequency, stable on ties.

**Depends on.** Foundation only. B's categories/accounts hooks already exist. FX: the currency chip is hidden until I (wave 3) provides `useFxRate`; foreign-currency saves set `fx_rate` and `amount_base` through `money.convert`.

**Acceptance.**
- A typical expense (amount, category, Save) is three taps; Quick Add opens in under 150ms; the keypad fills the bottom third; targets ≥44pt.
- The flight plays per DESIGN.md (pill, land bump, number roll, row wash, budget tick, `haptic('success')`, Undo toast) and has a Reduce Motion path.
- Editing a transaction re-applies payee memory and keeps `occurred_at` unless the date changed. Delete is soft with Undo; Recently deleted restores and purges.
- Search is instant and offline over payee, note, tags, category and amount, with the operator syntax; results highlight nothing in colour only.
- Bulk edit shows a count and a confirm for deletes; the inbox shows `needs_review` rows with Accept, Edit, Delete and "Accept all" (previewed).
- Activity stays 60fps at 10k rows (`content-visibility: auto` per day group; virtualise only if measured necessary). Day totals use my share and exclude transfers.

**Tests.** `search.ts` (operators, amounts, tags, people, case/accents); `predict.ts` (ranking, ties, cold start); keypad flows through `calc.ts` already tested; store-level tests for `saveDraft` (edit, slots merged into one `putAll`, payee memory, duplicate, soft delete/restore of a transaction with its lines and shares).

### B · Accounts, categories, modes (wave 1)

**Scope.** Accounts list and detail with running balance and a balance chart; add/edit/archive; reconcile ("the bank says ₹X" creates an `adjustment`); transfers between accounts (including different currencies via `to_amount`); credit-card cycle (limit and utilisation, statement day and due day, current cycle spend, "Pay card" as a transfer); net worth (assets minus liabilities, by account type, nightly snapshots read from `net_worth_snapshots`, area chart is drawn by F's charts later, so B ships the numbers and a simple list now); the category editor (two levels, icon and colour picker from the 13 palette colours, kind, budget type, reorder, merge which moves transactions, archive); the payment modes manager with each account's default mode.

**You own.**
- `src/features/accounts/**` (`AccountsScreen.tsx`, `AccountScreen.tsx`, `AccountSheet.tsx`, `ReconcileSheet.tsx`, `CreditCardCard.tsx`, `NetWorthScreen.tsx`, `AccountPicker.tsx`, `data.ts`)
- `src/features/categories/**` (`CategoriesScreen.tsx`, `CategoryScreen.tsx`, `CategorySheet.tsx`, `ModesScreen.tsx`, `data.ts`)
- `supabase/functions/_shared/core/networth.ts`, `supabase/functions/_shared/core/creditcard.ts`
- `tests/core-networth.test.ts`, `tests/core-creditcard.test.ts`, `tests/accounts.test.ts`

**Contracts.** Exports `AccountPicker`; Home slot `accounts` (accounts strip with net worth). Routes: `/accounts` (Mac sidebar root), `/accounts/:id`, `/networth`, `/settings/categories`, `/settings/categories/:id`, `/settings/modes`. Core: `netWorth(accounts, balances, rates, base)` returns `{ assets, liabilities, net, byType }` using `LIABILITY_TYPES`; `cardCycle(account, txns, today, tz)` returns `{ cycleStart, cycleEnd, spent, dueDate, daysToDue, utilisation, statementBalance }`. Balances come from `accountBalances` in `ledger.ts`, never re-derived.

**Depends on.** Foundation. A's `openQuickAdd` for "Add transaction" from an account (prefill `account_id`).

**Acceptance.**
- Account balances equal `opening_balance` plus movements from the opening date; the account detail list, the strip and net worth agree to the paisa. Credit cards and loans show money owed in words ("₹12,400 due"), not a bare negative.
- Reconcile previews the difference and creates one adjustment with a note; Undo restores. Archiving an account keeps its history and hides it from pickers.
- Merging categories shows the transaction count first, moves transactions, lines and budgets, and is undoable as one action (`remove` cascade rules in `store.ts`). Deleting a category with transactions asks where they go.
- Reordering is drag with a keyboard alternative. Colour picker shows all 13 swatches with names (not colour only).
- A transfer is never spending; a transfer between currencies stores both amounts.

**Tests.** `networth.ts` (assets/liabilities, include flags, archived, multi-currency); `creditcard.ts` (cycle boundaries, due day in short months, utilisation, zero limit); account balance reconciliation against `ledger.ts`; category merge/archive store tests.

### C · Home + budgets (wave 1)

**Scope.** Home dashboard and the budgeting system. Home: hero (spent this month against the budget, pacing line "₹1,200 under plan"), safe to spend today, the next 7 days of bills, accounts strip with net worth, goals, "You're owed ₹X · you owe ₹Y", review inbox badge, recent activity, one insight sentence, month header with swipe between periods. Budgets: overall monthly limit and optional category budgets of type fixed, flexible or non-monthly; rollover; per-month overrides that never rewrite past months; pacing (spent vs expected-by-today); end-of-month forecast from current pace and upcoming bills; safe to spend today; alerts at 80% and 100%; the setup wizard that suggests budgets from the last 3 months' averages.

**You own.**
- `src/features/home/**` (take over the prototype `HomeScreen.tsx` and `derive.ts`; replace the prototype maths with `core/budget.ts` but keep the `MonthView` shape)
- `src/features/budgets/**` (`BudgetsPanel.tsx`, `BudgetScreen.tsx`, `BudgetSheet.tsx`, `SetupWizard.tsx`, `data.ts`)
- `src/features/plan/PlanScreen.tsx`, `src/features/plan/panels.ts` (host)
- `supabase/functions/_shared/core/budget.ts`
- `tests/core-budget.test.ts`, `tests/budgets.test.ts`

**Contracts.** Hosts `homeSlots` and `planPanels`; provides the `budgets` panel. Routes: `/` (Home), `/plan` (root), `/budgets/:categoryId`, `/budgets/setup`. Core (pure, take `today`): `budgetFor(budgets, overrides, categoryId, period)`, `pace(limit, period, today)` (the expected-by-today line), `rolloverFor(...)`, `statusOf(spent, limit, pace)` returning `under | close | over` with the word, `safeToSpend({ limit, spent, reserved, plannedGoals, daysLeft })` (= (limit − spent − reserved − plannedGoals) ÷ days left, floored at 0, days left counts today), `forecastMonthEnd(...)`, `alertLevel(spent, limit, previous)` (none, 80, 100, each reported once per period), `suggestBudgets(history)`. Adds `data-fly="home-total"` on the hero amount and the `m-land` target.

**Depends on.** Foundation, `usePeriodSummary`. Reads bills via E's `recurrence.ts` later; until then `reserved` = 0 (the prototype already sums `recurrings`: keep it behind the same function).

**Acceptance.**
- Totals on Home equal the sum on Activity for the same period and month start day (custom `month_start_day`, February, year boundaries).
- Overrides apply to one period only; rollover carries unspent (or overspent) forward and never double counts; changing a budget never rewrites a closed month.
- Status is icon + word + the pace tick on the `ProgressBar`; crossing 80% plays one `m-nudge`; 100% uses `haptic('warning')`; no red for merely approaching a limit.
- Home answers its question in three seconds, has one hero, and degrades with no budget (a calm "Set a monthly limit" row, not an empty chart). Hero amount fits at XXXL.
- The wizard previews every suggestion and writes nothing until confirmed.

**Tests.** `budget.ts`: pacing at day 1/mid/last, 28/30/31-day months, custom start day, rollover chains, overrides, safe-to-spend (zero days left, negative left, with reserved), forecast, alert thresholds fire once, suggestions from 3 months. Home selectors reconcile with `usePeriodSummary`.

### D · People and splits (wave 2)

**Scope.** People (name, optional UPI ID and phone, colour or emoji), each with a balance and ledger; the split editor in Quick Add (equal, exact, percent, shares, itemised; "paid by" me or a person; fair paise remainders; **my share is what counts as my spending**); groups and trips (members, group ledger, everyone's net, a **simplified settle plan** with the minimum transfers, trip report by category); settle up (cash or UPI; "Pay via UPI" opens a UPI app with the amount filled, and on return asks "Did you pay ₹X to Rahul?"); lend/borrow with due date and reminder; the WhatsApp-ready share message via `navigator.share` with a link to the public read-only page `/s/<token>` (balance, unsettled items, UPI deep links, QR, copy UPI ID; revocable, 30-day default expiry).

**You own.**
- `src/features/people/**` (`PeopleScreen.tsx`, `PersonScreen.tsx`, `PersonSheet.tsx`, `SplitEditor.tsx`, `quickadd.tsx`, `SettleSheet.tsx`, `LendSheet.tsx`, `PersonPicker.tsx`, `data.ts`), `src/features/groups/**` (`GroupsScreen.tsx`, `GroupScreen.tsx`, `SettlePlan.tsx`, `data.ts`), `src/features/share/**` (`ShareSheet.tsx`, `SharedBalance.tsx`, the public page)
- `supabase/functions/_shared/core/splits.ts`, `simplify.ts`, `upi.ts`, `people.ts` (existing; keep `personBalances` and `owedTotals` signatures)
- `supabase/functions/api/share.ts`
- `tests/core-splits.test.ts`, `tests/core-simplify.test.ts`, `tests/core-upi.test.ts`, `tests/core-people.test.ts`, `tests/people.test.ts`

**Contracts.** Provides the Quick Add `split` and `lines` slots and Home `owed`. Slot value `SplitDraft` is defined in `splits.ts`; `patchTxn` sets `my_share`, `paid_by_person_id`, `group_id`; `rows` returns `shares` (and `transaction_lines` for `lines`) in the same `putAll`. Routes: `/people` (Mac sidebar root), `/people/:id`, `/groups`, `/groups/:id`, `/settle/:personId`, public `/s/:token` (outside the shell; no store, no `useNow`: use `zonedNow`). `GET /functions/v1/api/share/<token>` returns only that person's or group's balance and open items, never other people, accounts or categories beyond what the page shows; 404 for malformed, unknown, revoked or expired tokens; `Cache-Control: public, max-age=60`; increments `view_count`. Core: `splitAmount({ method, total, people, values })` returns exact shares summing to `total` (remainder spread fairly, stable order), `simplifyDebts(balances)` returns the minimum number of transfers, `upiLink({ vpa, name, amount, note })` plus app-specific schemes (verify GPay, PhonePe, Paytm on the device).

**Depends on.** A's `slots.ts` and `TransactionRow`; B's `AccountPicker` for the account a settlement hits; `ledger.ts` (`settlementEffect`).

**Acceptance.**
- Paying ₹900 for three: my Food spending rises ₹300, ₹600 is owed to me; a friend paying ₹900 for three raises my Food spending by ₹300 from no account and I owe ₹300. Balances, ledgers, reports and the share page agree.
- Every method sums exactly to the total; itemised splits handle tax/tip proportionally; no paise are created or lost.
- A six-expense Goa-trip group with mixed payers produces a settle plan with the minimum transfers; recording each transfer takes everyone to ₹0.
- The share page opens signed out on another browser, shows the right balance and pay buttons, honours revoke and expiry, is `noindex`, and leaks nothing else. Link generation uses a 22-char URL-safe random token.
- UPI return prompt records a settlement only on confirmation; settle-up animates (balance rolls to ₹0, check on the avatar, row leaves).

**Tests.** `splits.ts` (each method, remainders, itemised, 1 paisa edge, zero shares), `simplify.ts` (minimality on random nets, sum zero, ties stable), `upi.ts` (encoding, amount format, missing VPA), `people.ts` (existing cases plus settlements both directions, group settle-ups between others), share handler against a fake PostgREST (token rules, scoping, view count).

### E · Recurring, bills, subscriptions, loans, goals (wave 2)

**Scope.** Recurring rules (bill, subscription, income, EMI, SIP, transfer; daily/weekly/monthly/yearly with interval; "last day of month"; auto-post or remind-only; remind N days before; trial end; pause and cancel); subscription detection from history ("Looks like a subscription: Spotify ₹119/mo"), price-change alerts, monthly and yearly totals; the bills calendar (month grid with dots, upcoming list, "Mark paid" creates the transaction); loans/EMI (principal, rate and tenure give the EMI; amortisation table, interest left, prepayment what-if, payoff date); goals (name, emoji, colour, target, optional date and linked account; contributions manual or from a linked transaction; "Save ₹650/week to reach Goa trip by 20 Dec" with on-track/behind; milestones at 25/50/75% with a soft glow; 100% celebration with `LiquidFill`, `Bloom`, `DrawCheck`; shown once via `celebrated_at`); notification rules for these in `tick`.

**You own.**
- `src/features/recurring/**` (`BillsPanel.tsx`, `BillsCalendar.tsx`, `SubscriptionsView.tsx`, `RecurringScreen.tsx`, `RecurringSheet.tsx`, `quickadd.tsx`, `UpcomingBills.tsx`, `data.ts`), `src/features/loans/**` (`LoansPanel.tsx`, `LoanScreen.tsx`, `LoanSheet.tsx`, `data.ts`), `src/features/goals/**` (`GoalsPanel.tsx`, `GoalScreen.tsx`, `GoalSheet.tsx`, `GoalsStrip.tsx`, `quickadd.tsx`, `Celebration.tsx`, `data.ts`)
- `supabase/functions/_shared/core/recurrence.ts`, `emi.ts`, `goals.ts`, `notifications.ts` (create; I extends it in wave 3)
- `supabase/functions/api/tick.ts` (recurring auto-post, due notifications; I adds more rules in wave 3)
- `tests/core-recurrence.test.ts`, `tests/core-emi.test.ts`, `tests/core-goals.test.ts`, `tests/core-notifications.test.ts`, `tests/recurring.test.ts`, `tests/goals.test.ts`

**Contracts.** Provides the Plan panels `bills`, `loans`, `goals`, the Quick Add `repeat` and `goal` slots, Home `bills` and `goals`. Routes: `/bills` (calendar; subscriptions as a segment), `/recurring/:id`, `/loans/:id`, `/goals/:id`. Core (pure): `nextDates(rule, from, count)`, `obligationsIn(recurrings, period, fromDate)` returning the Minor still due (C consumes it), `detectRecurring(txns)`, `priceChange(rule)`, `emiSchedule({ principal, annualRate, months })` and `prepay(...)`, `goalPlan({ target, saved, targetDate, today })` returning per-week/month amounts and `onTrack | behind`, `milestones`. Auto-posted transactions get `source: 'recurring'`, `recurring_id` and `dedupe_key = 'recurring:<id>:<date>'` so a double `tick` never posts twice. Notification dedupe keys follow `<kind>:<entity id>:<date or threshold>`.

**Depends on.** A's `slots.ts`; C's `PlanScreen` and `panels.ts`, `homeSlots`; B's `AccountPicker`; the `recurrings`, `loans`, `goals`, `goal_moves` tables.

**Acceptance.**
- A rule on the 31st lands on the last day of shorter months and returns to the 31st; leap years and year-end are right; yearly rules on 29 Feb land on 28 Feb in common years.
- Detection finds similar-amount, regular-cadence payees and offers a one-tap rule; dismissals persist.
- Mark paid creates exactly one transaction and advances `next_due`; `tick` auto-posts at the configured hour once per due date, even if run twice.
- EMI math matches a reference amortisation to the paisa and the last instalment absorbs rounding; prepayment shows interest saved and the new payoff date.
- Goals: contributions never exceed what the account/transactions say; the celebration plays once, never on first load for an already-complete goal, and has a Reduce Motion path.

**Tests.** `recurrence.ts` (31st, Feb, leap, weekly/interval, end dates, paused, detection from noisy history), `emi.ts` (reference tables, zero rate, prepayment), `goals.ts` (plan, behind/on-track, milestones), `notifications.ts` (due windows, dedupe keys, timezone), `tick` rule handler against a fake DB (idempotent).

### F · Insights and charts (wave 2)

**Scope.** `src/ui/charts/*` and every Insights screen: spending by category (donut that drills into sub-categories, then transactions), monthly trend (stacked bars, 6 or 12 months, average line), cash flow (income vs expense, net, savings rate), Sankey from income to categories, net worth area chart by account type, calendar heatmap of daily spend, patterns by weekday and time of day, top payees, payment-mode split (UPI vs cash vs card), compare periods ("Food is ₹1,240 over your usual"), end-of-month forecast, subscriptions per year, trip reports; the **monthly recap** (story cards on the 1st) and **year in review** (shareable PNG cards). Every chart draws in once, scrubs with a haptic tick, has a VoiceOver summary and a "Show as table".

**You own.**
- `src/ui/charts/**` (planned: `Donut`, `Bars`, `StackedBars`, `LineArea`, `Sankey`, `Heatmap`, `Sparkline`, `Scrub`, `ChartTable`, `ChartFrame`)
- `src/features/insights/**` (`InsightsScreen.tsx`, `ReportScreen.tsx`, `RecapScreen.tsx`, `YearScreen.tsx`, `InsightLine.tsx`, `share.ts` for PNG cards, `data.ts`)
- `supabase/functions/_shared/core/reports.ts`
- `tests/core-reports.test.ts`, `tests/charts.test.ts`

**Contracts.** Reads `useLedger()` and the core only. Provides Home slot `insight` (one sentence, e.g. the largest deviation from usual). Routes: `/insights` (root), `/insights/:report`, `/recap`, `/year`. Core (pure, shared with H's tools): `spendingByCategory(txns, lines, period, tree)`, `monthlySeries`, `cashFlow`, `sankey`, `heatmap`, `weekdayPattern`, `topPayees`, `byMode`, `comparePeriods`, `forecast`, each returning plain data plus a `summary` sentence for the chart label. Charts take plain arrays and `ColorName`s; they never read the store.

**Depends on.** B's `networth.ts` (net worth series from `net_worth_snapshots` plus a live last point), C's `budget.ts` (forecast uses pace), E's `recurrence.ts` (subscriptions per year, optional). Charts follow the DESIGN.md "Charts" section exactly.

**Acceptance.**
- Report totals equal the sum of transactions for the period (my share, refunds netted, transfers excluded) and equal Home and Activity; sub-category drill-down sums to its parent.
- Draw-in once (`m-bar` with `--i`, `m-line`), scrub with `haptic('tick')`, touch-action leaves vertical scroll working; scrubbing 12 months of 10k transactions stays smooth.
- Every chart has an `aria-label` summary and a working table view; colours come from `data-c` and read in light, dark and Increase Contrast; labels respect Hide amounts.
- Thin data shows a one-line state with a real count, never an empty axis. The recap and year cards export as PNG with `navigator.share`/download.

**Tests.** `reports.ts` (reconciliation with `ledger.ts` on a fixture, split and refund cases, month start day, sub-category roll-up, compare periods, forecast, Sankey conservation: inflow = outflow), scale/path helpers and table output in `tests/charts.test.ts`.

### G · Capture, rules, import/export (wave 3)

**Scope.** Automation and capture: iOS Shortcuts (log expense by text or voice "250 chai cash" to `POST /capture/text`; Money summary for Siri; Bank SMS automation to `POST /capture/sms`) with setup screens (step by step plus a live test); the SMS parser for Indian bank, card and UPI messages (amount, debit/credit, last 4 digits, merchant/VPA, reference number, balance), rules and payee memory applied, dedupe by UPI reference or hash, inserted into the review inbox with a push ("₹240 · Swiggy · Food: tap to review"); the clipboard assist in Quick Add ("Add ₹240 from copied SMS?", a button because iOS needs a tap); the rules manager (conditions on payee, note, amount, account, mode, source with all/any; actions: set category, rename payee, add tags, set mode, exclude, mark reviewed; "Apply to past transactions" previews matches first); the CSV import wizard (column mapping, preview, dedupe, presets: Money Manager, Walnut/axio, Spendee, Splitwise, generic bank CSV); JSON backup restore; export CSV, full JSON and a printable monthly PDF statement (print CSS).

**You own.**
- `src/features/capture/**` (`ShortcutsScreen.tsx`, `SmsSetup.tsx`, `ClipboardAssist.tsx`), `src/features/rules/**` (`RulesScreen.tsx`, `RuleScreen.tsx`, `RuleSheet.tsx`, `ApplyPreview.tsx`, `data.ts`), `src/features/dataio/**` (`ImportWizard.tsx`, `ExportScreen.tsx`, `RestoreSheet.tsx`, `statement.css`, `data.ts`)
- `supabase/functions/_shared/core/sms.ts`, `quicktext.ts`, `rules.ts`, `dedupe.ts`, `csv.ts`
- `supabase/functions/api/capture.ts` (replaces any Chalk-era `shortcut.ts`)
- `tests/core-sms.test.ts` (60+ synthetic samples across HDFC, SBI, ICICI, Axis, Kotak, credit cards and UPI apps), `tests/core-quicktext.test.ts`, `tests/core-rules.test.ts`, `tests/core-dedupe.test.ts`, `tests/core-csv.test.ts`, `tests/capture.test.ts`
- Shortcut keys `mfs_…`: copy the approach of `src/lib/claude.ts` into your folder (only the SHA-256 in `access_tokens`, shown once, kept on the device)

**Contracts.** Routes: `/settings/shortcuts`, `/settings/rules`, `/settings/rules/:id`, `/settings/import`, `/settings/export`. Server: `capture/text`, `capture/sms`, `capture/summary`, authorised by `Authorization: Bearer mfs_…`; `kind = 'shortcut'` keys only; plain-sentence errors; `?format=text` for Siri. Core: `parseSms(text)` returns `{ amount, direction, last4, merchant, vpa, ref, balance, account hint } | null` (never throws, never guesses a direction), `parseQuickText(text, ctx)` ("250 chai cash"), `applyRules(rules, txnLike)`, `dedupeKey(...)`, `parseCsv(text, preset)`. Anything captured has `source: 'sms' | 'shortcut' | 'import'`, `needs_review: true` and a `dedupe_key`. Real SMS text is never stored beyond the parsed fields and a hash (privacy); the corpus is synthetic.

**Depends on.** A's inbox, `saveDraft`, `TransactionRow`; B's accounts for last-4 matching; wave 2's `notifications.ts` for the capture push.

**Acceptance.**
- A real-looking SMS posted twice yields one inbox row; unknown formats return a polite "couldn't read this" and store nothing; credits and debits are never swapped.
- Rules preview matches and counts before applying and apply as one undoable batch; payee memory and rules never overwrite a category the owner set by hand.
- Import previews the first rows, flags duplicates, reports skipped rows, and writes only on confirm into the inbox; restore refuses a file from a different schema version with a clear message and never merges silently.
- Exports include deleted-excluded live data only; CSV round-trips through the import wizard; the PDF statement prints cleanly on A4 from Safari.

**Tests.** The parser corpus (amounts with lakh grouping, `Rs.`/`INR`/`₹`, masked card numbers, UPI refs, credits vs debits, balances, promotional SMS rejected), quick text, rule precedence and conditions, dedupe stability, CSV quoting/BOM/dates/presets, capture handler against a fake PostgREST (auth kinds, scoping, idempotency).

### H · Claude connector (wave 3)

**Scope.** The MCP connector so the owner's Claude (Pro, no API) can read and help: tools `money_overview`, `list_categories`, `search_transactions`, `get_report`, `add_transactions` (bulk, dedupe keys, lands in the inbox), `update_transactions`, `get_uncategorized`, `create_rule`, `set_budget`, `create_goal`, `add_recurring`, `add_split`, `save_insight` (a markdown note shown in Insights); server instructions (confirm before any bulk write; never delete; everything Claude adds goes to the inbox); the connect screen (one-time `mfc_…` link, copy, revoke, last used); in-app launchers that open claude.ai with a ready prompt ("Import a bank statement (PDF/screenshot)", "Scan a receipt", "Split this bill from a photo", "Categorise my inbox", "Monthly review", "Find subscriptions I forgot"); Claude's notes in Insights.

**You own.**
- `supabase/functions/api/mcp.ts`, `supabase/functions/api/tools/**` (one file per tool group: `read.ts`, `write.ts`, `plan.ts`, `insights.ts`)
- `src/features/claude/**` (`ClaudeScreen.tsx`, `Launchers.tsx`, `prompts.ts`, `NotesList.tsx`, `data.ts`)
- `tests/mcp.test.ts`, `tests/claude.test.ts`

**Contracts.** Route: `/settings/claude`. Tools call the core modules (`reports.ts`, `budget.ts`, `search.ts`, `rules.ts`, `dedupe.ts`, `splits.ts`, `recurrence.ts`, `goals.ts`) and never duplicate their maths. Connector URL `…/functions/v1/api/mcp/mfc_<random>`; only the hash is stored, and MCP accepts `kind = 'connector'` keys only. Tool descriptions are written for Claude, schemas have `additionalProperties: false`, validation errors are sentences Claude can act on (`ToolError`). All writes: scope by `user_id`, `needs_review: true`, `source: 'claude'`, a `dedupe_key`, and a returned summary; no tool deletes anything. `save_insight` writes `insights` (kind `note` or `monthly_review`).

**Depends on.** Core from waves 1 and 2 (A `search`, C `budget`, D `splits`, E `recurrence`/`goals`, F `reports`), G's `rules`/`dedupe`.

**Acceptance.**
- `initialize`, `tools/list` and every `tools/call` work end to end against a fake PostgREST; a connector key never works on `/capture`, and a shortcut key never works on `/mcp`.
- A bulk `add_transactions` previews counts in its reply, dedupes against already-logged items, lands in the inbox, and is idempotent when replayed.
- `get_report` and `money_overview` totals equal the app's.
- The connect screen shows the link once, can revoke, never stores the raw key; prompts open claude.ai with the prompt also copied to the clipboard.

**Tests.** Handler tests for auth kinds, tool listing, validation errors, bulk idempotency, scoping by user; prompt builders.

### I · Trust, notifications, settings (wave 3)

**Scope.** App lock: Face ID/Touch ID through WebAuthn (platform authenticator with user verification) with a passcode fallback, relock after 1, 5 or 15 minutes; hide amounts (the eye toggle; `₹••••` everywhere, via `setPrefs({ hideAmounts })`); the app-switcher cover on `visibilitychange` (best effort); notification preferences and the remaining `tick` rules (budget 80% and 100%, low balance, card due, daily "log today?" only if nothing logged, weekly digest on Sunday, monthly recap, SMS capture confirmations); multi-currency (base currency, per-account and per-transaction currency with FX rate, daily FX from frankfurter.app into `fx_rates`, travel mode that sets the Quick Add default currency); number format (Indian or international) and compact L/Cr; theme (system/light/dark), tint, haptics; every Settings screen; Delete all data (typed confirmation).

**You own.**
- `src/features/settings/**` (`SettingsScreen.tsx`, `AppearanceSettings.tsx`, `PrivacySettings.tsx`, `NotificationsSettings.tsx`, `CurrencySettings.tsx`, `DataSettings.tsx`, `fx.ts` with `useFxRate`), `src/features/lock/**` (`LockGate.tsx`, `webauthn.ts`, `passcode.ts`, `Cover.tsx`)
- `supabase/functions/_shared/core/notifications.ts` (extend E's), `supabase/functions/api/tick.ts` (add rules and the nightly FX job after E), `supabase/functions/api/push.ts` (extend if needed)
- `tests/core-notifications.test.ts` (additions), `tests/lock.test.ts`, `tests/settings.test.ts`

**Contracts.** Routes: `/settings` (root; links to the other settings owned by B, G, H and itself), `/settings/appearance`, `/settings/privacy`, `/settings/notifications`, `/settings/currency`, `/settings/data`. `LockGate` wraps the shell; the lead mounts it in `App.tsx`. `useFxRate(from, date)` is consumed by A's currency chip. Travel mode is `profile.settings.travel_currency`. Passcodes are salted-hashed (PBKDF2) on the device only; the WebAuthn credential id is stored locally; lock never blocks the owner out permanently (sign out and sign back in is the documented recovery). `tick` rules call B's `cardCycle`, C's `alertLevel`, E's due-date logic through `notifications.ts`; every push has a dedupe key and respects the per-kind toggles in `profile.settings.notify`.

**Depends on.** A (Quick Add currency), B (cards, low balance), C (budget alerts), E (`notifications.ts`, `tick`), the push infrastructure (`src/lib/push.ts`, `api/push.ts`).

**Acceptance.**
- Lock prompts on open and after the chosen interval, falls back to passcode, and the cover hides amounts in the app switcher (best effort, documented).
- Hide amounts masks every screen, toast, chart label, share text and page title.
- Each notification kind can be toggled; a budget at 80% notifies once per period; a bill due tomorrow notifies once; nothing sends in quiet hours; the daily nudge only fires when nothing was logged.
- Changing number format or base currency re-renders every `<Amount>` consistently and never alters stored paise. FX conversion rounds once and is shown with its rate.
- Delete all data needs a typed confirmation, shows counts, removes the owner's rows and storage objects, and leaves the account.

**Tests.** `notifications.ts` additions (thresholds, quiet hours, dedupe, timezone), `tick` rules against a fake DB (idempotent), passcode hashing and lockout, FX rounding, formatting round-trips.

---

## After each wave (lead)

1. Review every changed file line by line (`git diff`); fix bugs; apply the cross-area wiring (routes, slot registries, `data-fly` attributes, `core` exports).
2. `npm run typecheck`, `npm test`, `deno check api/index.ts`, `npm run build`.
3. Visual QA of the new screens: iPhone light and dark, Mac, XXXL text, Reduce Motion, Reduce Transparency; glass in Chromium; count real-glass layers; zero page errors.
4. Update HANDOFF.md (what each agent built, decisions, departures from the briefs, open items) and, if a decision changed, this file and DESIGN.md.
5. Commit locally, tell the user what to check on the iPhone, and **stop at the hold point**.

## After wave 3 (wave 4, lead)

- Wire the cross-feature seams: Quick Add with splits, goals, recurring and FX; the inbox with rules; Home slots; Plan panels; lock gate.
- Full accessibility pass: VoiceOver, XXXL text, Reduce Motion, Reduce Transparency, contrast.
- Performance pass on the 10k-transaction fixture: list scroll, chart scrub, Quick Add open time, glass layer count.
- Copy, empty and error states.
- Deploy: apply `20261104000200_tick.sql` after `api` is deployed (`deno check`, then `--no-verify-jwt --use-api` or the Supabase MCP), create the Vercel project and GitHub repo, push `main` once the backend is live, and have the owner create the account themselves.
- End-to-end scenarios from the plan (log ₹240 Swiggy by UPI; split a ₹900 dinner; Goa trip settle plan; a real bank SMS via Shortcut with no duplicate; a statement through Claude; a goal reaching 100%; offline then sync to the Mac; app lock; push), then device checks on the iPhone and Mac.
