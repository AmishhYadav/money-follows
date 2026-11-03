# Money Follows

Personal finance PWA for the user's iPhone + Mac: expenses, income, transfers, accounts, budgets, bills, goals, people (IOUs, splits, groups) and insights. Free hosting (Vercel + Supabase). Claude integration only through the custom MCP connector, never the Claude API. Sibling of Chalk (`../chalk`, read-only reference: never edit it), whose infrastructure it reuses.

## Start here
- **Read `HANDOFF.md` first** (status, live IDs, gotchas, next steps) and update it before the session ends.
- `PRODUCT.md`: who it's for, principles, anti-references, voice. `DESIGN.md`: the liquid-glass system; **read it before touching any UI**. `FEATURES_PLAN.md`: waves, the shared agent brief, per-agent file ownership.
- The approved plan: `~/.claude/plans/i-want-to-start-cozy-wilkinson.md`.

## Product rules
- **Easy first.** Quick Add logs a typical expense in under 5 seconds with one thumb (amount, category, Save). Everything else sits under "More" or one level deeper.
- **Honest numbers.** Money is integer paise (`Minor`), never floats; round only at display. Account balance = opening balance + movements. Spending is *my share* (a ₹900 dinner for three is ₹300 spent). Refunds net their category. Transfers, adjustments and settlements are never spending or income.
- **India-first.** ₹ with lakh/crore grouping, compact ₹1.2L / ₹3.4Cr, UPI as a first-class payment mode, a custom month start day.
- **Nothing is lost.** Soft delete with Undo and a 30-day Recently deleted. Claude, SMS and imports land in the review inbox, never silently.
- **Privacy.** Owner-only RLS on every table, keys stored only as SHA-256 hashes, share links scoped, revocable and expiring, no third-party analytics, receipts in a private bucket.
- **Copy** is plain, specific, sentence case, like a sharp friend ("₹412 safe to spend today"). No guilt, no hype, no emoji, no exclamation marks.

## Design rules (DESIGN.md is the source of truth)
- Real glass (`backdrop-filter`) only on floating chrome: the tab capsule, the `fab`, the scrolled nav (`material`), sheet headers, menus, toasts, the Mac `side-glass`. **At most 3 real-glass layers on screen.** Repeated things (keypad keys, chips) use `glass-static`. Content sits on solid `card` / `hero`.
- Every money value goes through `<Amount>` (`src/ui/Amount.tsx`); plain text only through `useMoneyText()`. Never format amounts by hand. Big numbers use `num-display`, other amounts `num-money`, titles `type-display`.
- Colour has three jobs: category identity (`data-c`, `<CategoryIcon>`), money direction (income green with "+", expenses in ink, transfers muted) and status (always icon + word). One brand tint (`--tint*`, `data-tint`) for interaction. No red for ordinary spending.
- Motion: `transform` and `opacity` only, from CSS (`m-*` classes in `motion.css`) or the Web Animations API. `motion` library for drag gestures only. Never animate `filter`, `backdrop-filter`, `box-shadow` or size. Every animation has a Reduce Motion path. Celebrations only for real milestones.
- Haptics: `haptic('tick' | 'success' | 'warning')` from `@/lib/haptics`. Never the older `haptic()` in `@/lib/device`.
- iOS behaviour: large titles, sheets, swipe back, swipe rows, context menus, safe areas, 44pt targets, Dynamic Type. Mac: sidebar, inspector, keyboard shortcuts.
- Accessibility: WCAG 2.2 AA in light and dark; VoiceOver labels on amounts and charts (summary plus table); Reduce Transparency / Increase Contrast swap glass for solid.

## Code
- **Core first.** All finance math lives in `supabase/functions/_shared/core/` (alias `@core/*` in vite, tsconfig and vitest), dependency-free with explicit `.ts` imports, so the app and Deno share it. It ships with tests in `tests/core-*.test.ts`. Screens call core; they never re-derive totals.
- **Data.** Zustand store with a per-table IndexedDB snapshot and an outbox (`src/data/`). Write only through `put` / `putAll` / `putMany` / `patch` / `remove` / `restore` / `purge` / `patchProfile` from `@/data/store`, normally via a feature `data.ts`. `remove` is a soft delete that returns its timestamp; `restore` is Undo; `purge` deletes for good. Never mutate rows in place. Start new rows from `rowBase()`.
- **Selectors.** A Zustand selector must return a stored reference, never a new array or object. Select the table (`useTable('transactions')`) and derive with `useMemo`. Shared derived data comes from `useLedger()` (live transactions, local dates, lines, balances), `usePeriod(offset)` and `usePeriodSummary(period)` in `@/data/hooks`.
- **Prefs.** Per-device settings (tint, hide amounts, haptics) come from `usePrefs` and `setPrefs` in `@/lib/prefs`, not the synced profile.
- **Server.** One Edge Function `api` (`verify_jwt=false`), routed by path (account, push, tick, mcp, capture, share). The service role bypasses RLS: scope every server query by `user_id`.
- Tailwind 4: plain CSS goes in `@layer base` / `components`. Use `useBack(fallback)`, never `navigate(-1)`. npm, not pnpm.

## Commands
- `npm run dev` · `npm run typecheck` · `npm test` · `npm run build`
- `cd supabase/functions && npx -y deno check api/index.ts`
- Visual QA: `npm run qa:serve` (leave running), then script Playwright WebKit with `scripts/qa/harness.mjs` (fake data, never touches Supabase). `npm run qa:shoot` for screenshots, `npm run qa:preview` for a clickable window. **Judge glass blur in Chromium; headless WebKit draws no blur.** See `scripts/qa/README.md`.
- Deploy the function: `supabase functions deploy api --no-verify-jwt --use-api` (the Supabase CLI crashes on this Mac; see HANDOFF.md for the MCP route).
- Pushing `main` deploys production. Push only reviewed, green, backend-ready state.

## Building with agents
- At most **3 parallel Sonnet agents, effort high**. The lead (Claude) writes the shared brief, gives each agent strict file ownership (`FEATURES_PLAN.md`) and reviews every changed file line by line before anything is committed.
- Agents never touch files they don't own, the never-edit list in `FEATURES_PLAN.md`, or Chalk. A change needed elsewhere goes in their report.
- After each wave: typecheck, tests, `deno check`, build, visual QA, update HANDOFF.md, then **stop at the hold point** and wait for the user. Hold points: design sign-off (Phase 0), after each wave, before the first deploy.

## Never
- Never create the owner account with test data: the app allows one account and it must be the user's.
- Never put secrets in chat or the repo; generate them in Vault or inside the function. The Supabase publishable key in `src/config.ts` is the only key that belongs in the repo.
- Never delete or overwrite user data in bulk (connector, import, rules) without a preview and explicit confirmation.
- Never use floats for money, `navigate(-1)`, more than three real-glass layers on a screen, or red for ordinary spending.
- Never edit `../chalk`. Subagents never apply migrations, deploy, commit or push; the lead does.
