# Wave 3 Status & Complete Build Inventory

Last updated: 2026-11-07 (Wave 3 subagents G, H, I stopped at user request after writing their modules, screens, server handlers, and test suites).

---

## 1. Summary of Waves 1–3

| Wave | Area | Status |
|---|---|---|
| **Phase 0** | Design system, core money/ledger/dates, local-first store & sync, shell, Home & Quick Add prototypes, QA harness | **Complete & verified** (`82b6b7e`–`64898db`) |
| **Wave 1** | **A** Quick Add + Activity · **B** Accounts, categories, modes · **C** Home + budgets | **Complete, wired & verified** (`7465094`–`ed7d1d1`) |
| **Wave 2** | **D** People, splits, groups, share links · **E** Recurring, bills, loans, goals, tick · **F** Insights, reports, recaps, charts | **Complete, wired & verified** (`79c4f8b`–`bdcc758`, 539/539 tests passing) |
| **Wave 3** | **G** Capture, rules, import/export · **H** Claude MCP connector · **I** Trust, lock, notifications, FX, settings | **Code & tests written on disk** (`447c6bc`–`391a339`); awaiting lead wiring & type/helper alignment (see Section 5) |

---

## 2. Wave 2 Completed & Verified Inventory

### Agent D · People, Splits, Groups & Public Share Pages
- **Core (`supabase/functions/_shared/core/`):**
  - `splits.ts` (`splitAmount`, equal/exact/percent/shares/itemised, fair paise remainders)
  - `simplify.ts` (`simplifyDebts` minimum transfers)
  - `upi.ts` (`upiLink`, `upiAppLinks`)
  - `qr.ts` (`qrEncode`, `qrPath`)
  - `sharepage.ts` (`buildPersonPage`, `buildGroupPage`, `isShareToken`, `shareLinkState`)
  - `people.ts` (`personBalances`, `owedTotals`, settlement effects)
- **Server (`supabase/functions/api/`):**
  - `share.ts`, `shareserve.ts` (`GET /functions/v1/api/share/:token`)
- **Screens & Components (`src/features/`):**
  - `people/`: `PeopleScreen.tsx`, `PersonScreen.tsx`, `PersonSheet.tsx`, `SettleScreen.tsx`, `SettleSheet.tsx`, `LendSheet.tsx`, `SplitEditor.tsx`, `LinesEditor.tsx`, `PersonPicker.tsx`, `PersonAvatar.tsx`, `OwedSlot.tsx`, `quickadd.tsx` (`splitSlot`, `linesSlot`), `data.ts`, `parts.tsx`
  - `groups/`: `GroupsScreen.tsx`, `GroupScreen.tsx`, `GroupSheet.tsx`, `GroupRow.tsx`, `SettlePlan.tsx`, `data.ts`
  - `share/`: `SharedBalance.tsx` (public `/s/:token`), `ShareSheet.tsx`, `data.ts`

### Agent E · Recurring, Bills, Subscriptions, Loans & Goals
- **Core (`supabase/functions/_shared/core/`):**
  - `recurrence.ts` (`nextDates`, `obligationsIn`, `detectRecurring`, `priceChange`, `autoPostPlan`, `postingFor`)
  - `emi.ts` (`emiSchedule`, `prepay`)
  - `goals.ts` (`goalPlan`, `goalProgress`, `plannedForPeriod`, `shouldCelebrate`, `MILESTONES`)
  - `notifications.ts` (`billNotices`, `goalNotices`, `iouNotices`, `noticeKey`)
- **Server (`supabase/functions/api/`):**
  - `tick.ts` (recurring auto-post and due-date push notifications)
- **Screens & Components (`src/features/`):**
  - `recurring/`: `BillsPanel.tsx`, `BillsCalendar.tsx`, `SubscriptionsView.tsx`, `RecurringScreen.tsx`, `RecurringSheet.tsx`, `UpcomingBills.tsx`, `quickadd.tsx` (`repeatSlot`), `data.ts`, `parts.tsx`
  - `loans/`: `LoansPanel.tsx`, `LoanScreen.tsx`, `LoanSheet.tsx`, `data.ts`
  - `goals/`: `GoalsPanel.tsx`, `GoalScreen.tsx`, `GoalSheet.tsx`, `GoalsStrip.tsx`, `Celebration.tsx`, `quickadd.tsx` (`goalSlot`), `data.ts`, `parts.tsx`

### Agent F · Insights, Reports, Recaps & Charts
- **Core (`supabase/functions/_shared/core/`):**
  - `reports.ts` (`spendingByCategory`, `monthlySeries`, `cashFlow`, `sankey`, `heatmap`, `weekdayPattern`, `topPayees`, `byMode`, `comparePeriods`, `forecast`, `subscriptionReport`, `tripReport`)
- **Chart Kit (`src/ui/charts/`):**
  - `ChartFrame.tsx`, `ChartLegend.tsx`, `ChartTable.tsx`, `Donut.tsx`, `Bars.tsx`, `StackedBars.tsx`, `LineArea.tsx`, `TimeChart.tsx`, `BalanceChart.tsx`, `NetWorthChart.tsx`, `PaceChart.tsx`, `DailyBars.tsx`, `SpendDonut.tsx`, `Sankey.tsx`, `Heatmap.tsx`, `Sparkline.tsx`, `Scrub.tsx`, `index.ts`
- **Screens & Components (`src/features/insights/`):**
  - `InsightsScreen.tsx`, `ReportScreen.tsx`, `RecapScreen.tsx`, `YearScreen.tsx`, `StoryCards.tsx`, `InsightLine.tsx`, `SpendDonut.tsx`, `catalog.ts`, `data.ts`, `parts.tsx`, `share.ts`, and `reports/{Calendar,CashFlow,Categories,Compare,Flow,Forecast,Modes,NetWorth,Patterns,Payees,Subscriptions,Trend,Trips}.tsx`

### Wave 2 Lead Wiring (Completed)
- All 13 Wave 2 routes wired in `src/app/routes.tsx` + `/s/:token` in `src/app/App.tsx`.
- `homeSlots` (`accounts`, `owed`, `bills`, `goals`, `insight`, `inbox`), `planPanels` (`budgets`, `bills`, `goals`, `loans`), and `quickAddSlots` (`split`, `lines`, `repeat`, `goal`) wired.
- `share: handleShare` wired in `supabase/functions/api/index.ts` and `scripts/qa/mock.mjs`.
- `useReserved` → `useObligations` and `usePlannedGoals` → `usePlannedGoalsFor` wired in `src/features/budgets/select.ts`.

---

## 3. Wave 3 Files Built (Before Stopping Subagents)

### Agent G · Capture, Rules, Import/Export
- **Core (`supabase/functions/_shared/core/`):**
  - `sms.ts` — Indian bank/card/UPI SMS parser (`parseSms`, amount, debit/credit, last4, merchant, VPA, reference number, balance, promo/OTP rejection)
  - `quicktext.ts` — Natural shorthand parser (`parseQuickText`, e.g., `"250 chai cash"`, `#tags`, dates, transfers)
  - `rules.ts` — Rule engine (`applyRules`, condition matching `all`/`any`, priority order, manual category protection, batch preview, payee memory)
  - `dedupe.ts` — Pure FIPS 180-4 SHA-256, `smsHash`, `dedupeKey`, `isDuplicate`
  - `csv.ts` — RFC-4180 CSV parser & serializer, preset detection (`money_manager`, `walnut`, `spendee`, `splitwise`, `generic_bank`)
- **Server (`supabase/functions/api/`):**
  - `capture.ts` — `POST /capture/text`, `POST /capture/sms`, `GET|POST /capture/summary` authenticated via `mfs_…` (`kind = 'shortcut'`) keys, idempotent `dedupe_key`, review inbox insertion, push notification
- **Screens & Features (`src/features/`):**
  - `capture/keys.ts` — `mfs_…` shortcut token generation (SHA-256 hashed in `access_tokens`) and local test helpers
  - `capture/ShortcutsScreen.tsx` — Step-by-step iOS Shortcuts setup (`Log Expense`, `Ask Money Summary`, `Bank SMS`) + live tester
  - `capture/SmsSetup.tsx` — iOS Personal Automation setup for Indian bank SMS + live SMS parser preview
  - `capture/ClipboardAssist.tsx` — Quick Add clipboard banner (`"Add ₹240 from copied SMS?"`)
  - `rules/data.ts`, `rules/RulesScreen.tsx`, `rules/RuleScreen.tsx`, `rules/RuleSheet.tsx`, `rules/ApplyPreview.tsx` — Rules list, editor, priority ordering, and undoable batch preview/apply
  - `dataio/data.ts`, `dataio/ImportWizard.tsx`, `dataio/ExportScreen.tsx`, `dataio/RestoreSheet.tsx`, `dataio/statement.css` — CSV import wizard with column mapping/dedupe/inbox confirm, CSV/JSON/printable A4 statement export, and schema-checked JSON backup restore
- **Tests (`tests/`):**
  - `tests/core-sms.test.ts` (60+ synthetic Indian bank/UPI/card SMS samples + 16 rejection samples)
  - `tests/core-quicktext.test.ts`
  - `tests/core-rules.test.ts`
  - `tests/core-dedupe.test.ts`
  - `tests/core-csv.test.ts`

### Agent H · Claude MCP Connector
- **Server (`supabase/functions/api/`):**
  - `mcp.ts` — Stateless Streamable HTTP JSON-RPC 2.0 handler (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`), authenticating `mfc_…` (`kind = 'connector'`) keys only
  - `tools/shared.ts` — Context loader, `ToolError`, schema builders, user-scoped PostgREST helpers
  - `tools/read.ts` — `money_overview`, `list_categories`, `search_transactions`, `get_report`, `get_uncategorized`
  - `tools/write.ts` — `add_transactions` (bulk, idempotent `dedupe_key`, lands in inbox with `needs_review: true`, `source: 'claude'`), `update_transactions`, `add_split`
  - `tools/plan.ts` — `create_rule`, `set_budget`, `create_goal`, `add_recurring`
  - `tools/insights.ts` — `save_insight` (markdown note/monthly_review stored in `insights`)
- **Screens & Features (`src/features/claude/`):**
  - `ClaudeScreen.tsx` — One-time `mfc_…` connector URL generator, copy, revoke, last-used status, and prompt launchers
  - `Launchers.tsx` & `prompts.ts` — 6 ready prompts (`Import a bank statement`, `Scan a receipt`, `Split this bill from a photo`, `Categorise my inbox`, `Monthly review`, `Find subscriptions I forgot`) that copy & open `claude.ai`
  - `NotesList.tsx` — Renders Claude's saved markdown notes & monthly reviews
  - `data.ts` — Connector token hooks and `insights` table helpers
- **Tests (`tests/`):**
  - `tests/mcp.test.ts` — **16/16 passing** (auth kind isolation, `initialize`, `tools/list`, every `tools/call`, validation errors, bulk idempotency, user scoping)
  - `tests/claude.test.ts` — **10/10 passing** (prompt builders, connector URL formatting, token lifecycle)

### Agent I · Trust, Notifications, FX & Settings
- **Core & Server (`supabase/functions/`):**
  - `_shared/core/notifications.ts` — Extended with budget 80%/100% alerts, low balance, credit-card due, daily log nudge (only when 0 logged today), weekly Sunday digest, monthly recap, SMS capture confirmation, quiet hours, and `isNotifyEnabled` per-kind toggle checks
  - `api/tick.ts` — Extended with the new notification kinds + nightly FX rate sync from `api.frankfurter.app` into `fx_rates`
- **Screens & Features (`src/features/`):**
  - `lock/webauthn.ts`, `lock/passcode.ts`, `lock/Cover.tsx`, `lock/LockGate.tsx` — WebAuthn platform authenticator (Face ID / Touch ID), PBKDF2-SHA256 salted passcode fallback with exponential lockout, relock interval (`0 | 1 | 5 | 15` min), and app-switcher privacy cover on `visibilitychange`
  - `settings/SettingsScreen.tsx` — Root `/settings` screen linking Appearance, Privacy & lock, Notifications, Currency & travel, Categories, Payment modes, Shortcuts & SMS, Rules, Claude connector, Import, Export, and Data & account
  - `settings/AppearanceSettings.tsx` — Theme (`system | light | dark`), brand tint (`mint | indigo | amber | rose`), number format (`en-IN | intl`), compact `L/Cr`, haptics
  - `settings/PrivacySettings.tsx` — Hide amounts toggle (`₹••••`), App Lock toggle, Face ID setup, passcode change, relock timer
  - `settings/NotificationsSettings.tsx` — Push subscription status, test push button, quiet hours, reminder time, and per-kind toggles
  - `settings/CurrencySettings.tsx` — Base currency, travel mode default currency (`profile.settings.travel_currency`), live/cached FX rates table, manual refresh
  - `settings/DataSettings.tsx` — Storage/sync status, export/import links, and typed-confirmation `DELETE` for erasing all data via `/functions/v1/api/account`
  - `settings/fx.ts` — `useFxRate(from, date)`, `fetchLatestFxRates`, cached `fx_rates` lookup + inversion/triangulation
- **Tests (`tests/`):**
  - `tests/core-notifications.test.ts` — **19/19 passing**
  - `tests/lock.test.ts` — **6/6 passing**
  - `tests/settings.test.ts` — **6/6 passing**

---

## 4. Current Test Suite Status

- **Passing test files (34 files, 608 passing tests):**
  - All 30 Wave 1 & Wave 2 test files (539 tests)
  - `tests/core-notifications.test.ts` (19 tests)
  - `tests/mcp.test.ts` (16 tests)
  - `tests/claude.test.ts` (10 tests)
  - `tests/lock.test.ts` (6 tests)
  - `tests/settings.test.ts` (6 tests)
  - Plus 12 passing tests inside `core-sms`, `core-dedupe`, `core-csv`

---

## 5. Remaining Wave 3 Lead Integration & Cleanup Checklist (Next Session)

1. **Export missing small helpers in lead-owned core files (`text.ts`, `dates.ts`, `types.ts`):**
   - `supabase/functions/_shared/core/text.ts`: export `fold(s)` (lowercase + NFKD accent strip + trim) and `cleanPayee(s)` (cleaned display merchant name) expected by Agent G's `sms.ts`, `dedupe.ts`, `rules.ts`, `csv.ts`, `quicktext.ts`.
   - `supabase/functions/_shared/core/dates.ts`: export `isISODate(s)` (`/^\d{4}-\d{2}-\d{2}$/` + valid calendar check) and `todayISO(tz?)` expected by Agent G's `quicktext.ts`, `csv.ts`, and `capture/keys.ts`.
   - `supabase/functions/_shared/core/types.ts`: export type aliases `ISODate = LocalDate` and `UUID = string` expected by Agent G's modules.
2. **Fix TypeScript mismatches in Agent G's UI screens (`src/features/{capture,rules,dataio}/**`):**
   - Align imports with actual UI kit (`Card` from `@/ui/Card`, `Glyph` from `@/ui/icons`, store helpers `put`/`putAll`/`patch`/`remove`/`useDB` from `@/data/store`, `useTable` from `@/data/hooks`, and `Transaction` field names `amount` / `amount_base` instead of `native_amount`).
   - Add `tests/capture.test.ts` for `/capture/text`, `/capture/sms`, `/capture/summary` handler tests.
3. **Wire Wave 3 Routes & Components (Lead-owned files):**
   - `src/app/routes.tsx`: register
     - `settings` → `src/features/settings/SettingsScreen` (`SettingsScreen`)
     - `settings/appearance` → `src/features/settings/AppearanceSettings` (`AppearanceSettings`)
     - `settings/privacy` → `src/features/settings/PrivacySettings` (`PrivacySettings`)
     - `settings/notifications` → `src/features/settings/NotificationsSettings` (`NotificationsSettings`)
     - `settings/currency` → `src/features/settings/CurrencySettings` (`CurrencySettings`)
     - `settings/data` → `src/features/settings/DataSettings` (`DataSettings`)
     - `settings/claude` → `src/features/claude/ClaudeScreen` (`ClaudeScreen`)
     - `settings/shortcuts` → `src/features/capture/ShortcutsScreen` (`ShortcutsScreen`)
     - `settings/sms` → `src/features/capture/SmsSetup` (`SmsSetup`)
     - `settings/rules` → `src/features/rules/RulesScreen` (`RulesScreen`)
     - `settings/rules/:id` → `src/features/rules/RuleScreen` (`RuleScreen`)
     - `settings/import` → `src/features/dataio/ImportWizard` (`ImportWizard`)
     - `settings/export` → `src/features/dataio/ExportScreen` (`ExportScreen`)
   - `src/app/App.tsx`: wrap `<Shell />` in `<LockGate>` from `src/features/lock/LockGate.tsx`.
   - `supabase/functions/api/index.ts`: wire `mcp: handleMcp` (`./mcp.ts`) and `capture: handleCapture` (`./capture.ts`), removing them from `later`.
   - `src/features/insights/InsightsScreen.tsx`: render `<NotesList />` from `src/features/claude/NotesList.tsx`.
4. **Run full checks & Visual QA:**
   - `npm run typecheck`, `npm test`, `cd supabase/functions && npx -y deno check api/index.ts`, `npm run build`, and Playwright visual QA on all new `/settings/*` routes.

