# Product

## Register

product

## Platform

web (installable PWA: iPhone Home Screen and Mac Dock)

## Users

One person: the owner, a design-focused college student in India (timezone Asia/Kolkata) with an iPhone and a Mac, a Claude Pro subscription (no API key) and free hosting only. Money comes as a monthly allowance, sometimes a stipend or freelance income, and goes out mostly by UPI, with some cash and a credit card. Most sessions are a five-second log between lectures, in a bright corridor, one thumb. The longer sessions are in the evening: "how is this month going, can I afford the trip, who owes me".

## The problem

Every good money app puts its best features behind a subscription: recurring-bill detection, rollover budgets, custom rules, cash-flow charts, net worth, goals with plans, unlimited splits, receipt scanning, app lock, export. The free tiers are crippled, built for another country (no UPI, no lakh/crore, no Indian bank SMS) or both. And friends who owe you money don't install a second app.

## Product purpose

Money Follows is a personal ledger that answers three questions without effort: where did my money go, how much can I safely spend today, and who owes whom. It records an expense in seconds, keeps numbers that always reconcile, plans around bills and goals, and uses the owner's own Claude (through a custom connector) for the heavy lifting: reading statements and receipts, categorising a backlog, writing a monthly review.

Success: the owner opens Money Follows instead of a bank app, logs without thinking, trusts every total, and sends a friend a WhatsApp reminder that carries a private balance page with a UPI pay button.

## Positioning

The calm, native-feeling money app that has every paid feature and none of the paywalls. Looks like a first-party iOS 26 app (liquid glass on floating chrome, solid cards for content, SF Rounded numbers) and counts like a careful accountant.

## Brand personality

Calm, precise, quietly delighted. Numbers are the hero. Satisfying moments (an expense flying into the month's total, a goal jar filling) happen when something real happened, never as decoration. Copy sounds like a sharp friend: "₹412 safe to spend today", "Food is ₹1,240 over your usual", never motivational fluff.

## Principles

1. **Easy first.** The common thing (log an expense) takes seconds and one thumb. Everything else hides under "More" or one level deeper. One primary action per view.
2. **Honest numbers.** Integer paise, never floats. Balances reconcile with transactions; reports use *my share*; refunds net their category; transfers are never spending. The app never hides an uncomfortable figure or inflates a good one, and every figure is explainable in a plain sentence.
3. **India-first.** ₹, lakh/crore grouping (`1,00,000`), compact `₹1.2L` / `₹3.4Cr`, UPI as a payment mode and a pay button, Indian bank SMS formats, a custom month start (allowance day), festivals and trips as groups.
4. **Nothing is lost.** Deletes are soft with Undo and 30 days in Recently deleted. Anything from Claude, SMS or an import lands in a review inbox first. Destructive and bulk actions preview before they run.
5. **Privacy.** One owner, owner-only rows, hashed keys, no analytics, a private receipts bucket, Face ID lock, a hide-amounts eye. Share links show one person's balance, expire and can be revoked.
6. **Calm.** Glass is chrome, content is solid. Colour means something (category, direction, status). Motion confirms; it never loops for attention.

## Anti-references

- Ad-like badges, "NEW" pills, upsell banners, anything that looks like it wants a tap for its own sake.
- Streak flames, points, mascots, confetti showers. A goal reached gets one calm bloom.
- Guilt copy: "You overspent!", "Oops!", red alarm banners, shaming a latte.
- Cluttered dashboards: ten widgets, tiny text, charts nobody asked for. Home answers its question in three seconds.
- Red for ordinary spending. Expenses are ink; only a real problem (over budget, overdue) uses status colour, and always with an icon and a word.
- Bank-portal greys, raw record dumps, generic AI-dashboard gradient blobs and glass cards everywhere.

## Voice and copy rules

Plain, specific, sentence case, short. Real numbers over adjectives. No exclamation marks, no emoji, no hype, no blame. Say what happened and what to do.

| Instead of | Write |
|---|---|
| You've overspent your Food budget! | Food is ₹340 over. ₹1,200 left in Shopping if you want to move some. |
| Great job! Transaction saved successfully! | Saved. (with Undo) |
| Oops, something went wrong | Couldn't sync. Your changes are saved here and will go when you're online. |
| You have no transactions yet | Nothing logged today. Tap + to add one. |
| Budget alert: 80% used | Food is at 80%: ₹2,400 of ₹3,000, with 11 days left. |
| Delete this item? | Delete "Swiggy ₹240"? It stays in Recently deleted for 30 days. |
| Rahul owes you money | Rahul owes you ₹450 |
| Spending is up 23% | Food is ₹1,240 over your usual |
| Safe daily spend: 412 | ₹412 safe to spend today |

Rules of thumb: amounts always through `<Amount>` or `useMoneyText()`; dates as "Today", "Yesterday", "Thu 23 Oct"; status as icon + word (Under, Close, Over); empty states use real data and one line on what to do; error messages say what is safe.

## Feature map

Condensed from the approved plan. Letters are build agents (see `FEATURES_PLAN.md`).

| Area | What it does | Agent |
|---|---|---|
| Quick Add | Calculator keypad (`120+45`), 8 predicted categories, account/mode/date chips, templates, "Save & add another", the record flight | A |
| Activity | Day-grouped list with totals, instant offline search (`>500`, `#trip`, `@rahul`, `upi`), filters, swipe and bulk edit, review inbox, Recently deleted, receipts | A |
| Accounts and net worth | Cash, bank, credit card, wallet, UPI Lite, loan, investment, asset, liability; reconcile; card cycle and due day; nightly net-worth snapshots | B |
| Categories and modes | Two-level categories with merge/reorder/archive, India-first defaults, payment modes incl. UPI | B |
| Home and budgets | Hero with pacing, safe to spend today, bills in the next 7 days, accounts strip, owed/owe; flexible budgets with rollover, month overrides, forecast, alerts at 80% and 100% | C |
| People and splits | Own ledger, people with UPI IDs, split editor (equal, exact, %, shares, itemised), groups and trips, simplified settle plan, lend/borrow, UPI settle-up, WhatsApp reminder with a private `/s/<token>` page | D |
| Recurring, bills, loans, goals | Recurring rules, subscription detection, bills calendar, trial-end and price-rise alerts, EMI planner with prepayment what-if, goals with a weekly plan, jar and bloom | E |
| Insights | Category donut, trends, cash flow, Sankey, net worth, heatmap, patterns, merchants, compare periods, forecast, monthly recap and year in review | F |
| Capture and rules | iOS Shortcuts for voice/text and bank SMS, review inbox, clipboard assist, rules with payee memory, CSV import with presets, CSV/JSON/PDF export | G |
| Claude connector | MCP tools to read, search, import statements and receipts, categorise a backlog, add rules, budgets and goals; everything lands in the inbox | H |
| Trust and settings | Face ID/passcode lock, hide amounts, app-switcher cover, notifications, multi-currency with travel mode, formats, Delete all data | I |

### What a PWA can't do, and our workaround

| Can't | Workaround |
|---|---|
| Bank sync (Account Aggregator needs a regulated licence) | iOS Shortcuts SMS automation, Claude statement import, CSV import |
| Home-screen widget | A Shortcuts "Log expense" button and Siri voice log |
| Read SMS | The Shortcuts "Message" automation posts bank SMS to our parser |
| True glass refraction in Safari (SVG `backdrop-filter: url()` is Chromium-only) | Blur + saturate + specular rim; static glass for repeated elements |
| Reliable haptics | Hidden `<input switch>` trick, progressive enhancement only, never the sole feedback |
| Auto-read the clipboard | A "Add ₹240 from copied SMS?" button (iOS needs a tap) |
| Background work when closed | Server `tick` (pg_cron) plus Web Push for installed PWAs |

## Accessibility and inclusion

WCAG 2.2 AA contrast in light and dark. Text follows Dynamic Type up to XXXL. Amounts have spoken labels ("minus 240 rupees, Food, today"); charts have a summary and a table. Status is never colour alone. Targets are at least 44pt. Reduce Motion replaces flights and blooms with a crossfade and a toast. Reduce Transparency and Increase Contrast replace glass with solid surfaces. Full keyboard support on Mac.
