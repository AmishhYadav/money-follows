# Money Follows design system

The look since 2026-11-03: **iOS 26 liquid glass on the floating chrome, solid cards for content, SF Rounded numbers, colour carried by category.** It is a native-feeling PWA: large titles, sheets, swipe rows, safe areas, Dynamic Type.

Source files: tokens and utilities in `src/styles/index.css`; glass in `src/styles/glass.css`; motion in `src/styles/motion.css`. Pieces: `src/ui/` (`Amount`, `CategoryIcon`, `Card`, `Progress`, `icons`, the copied Chalk kit `Sheet`, `Screen`, `List`, `Controls`, `Toast`, `SwipeRow`, `Lens`, `Motion`, `Button`) and `src/ui/fx/` (`flyTo`, `Bloom`, `LiquidFill`, `RollingAmount`). Libraries: `src/lib/{haptics,prefs,device,theme,nav,platform}.ts`.

The brand tint is **mint**, chosen by the owner at the design hold point (2026-11-04); `indigo`, `blue` and `ink` stay as options in Settings. Until the next session applies it, the code default is still indigo (see HANDOFF.md). Code against `--tint*` tokens, never a hue.

## Principles

1. **Glass is chrome, content is solid.** Real glass (`backdrop-filter`) only on floating chrome: the tab capsule, the `fab`, the scrolled nav bar, sheet headers, menus and the Mac sidebar. **At most 3 real-glass layers on screen.** Repeated elements (keypad keys, chips) use *static glass*: gradient, rim and highlight, no blur. Cards that hold numbers are solid so digits stay crisp.
2. **Numbers are the hero.** Every amount is `<Amount>`: SF Rounded (`ui-rounded`), tabular figures. On big amounts the ₹ is about 56% size and raised; paise are about 50% size in `ink-2`. Big amounts shrink to fit.
3. **Colour has three jobs.**
   - Category identity: a 13-colour iOS palette (`data-c`), as a solid plate with a white glyph or a soft tint.
   - Money direction: income is green with a "+"; expenses are ink with no sign and no red; transfers are muted.
   - Status (on track / close / over): always icon + word, never colour alone.
   - One brand **tint** for interactive states and the primary action.
4. **Native, not ported.** Large titles, sheets with detents, swipe back, swipe rows, context menus, concentric radii (card 22, inner 14, sheet 34), safe areas, Dynamic Type.
5. **Motion confirms.** `transform` and `opacity` only, from CSS or the Web Animations API, under 700ms for direct feedback. Celebrations are reserved for real milestones (a goal reached). Nothing loops for attention.
6. **Calm by default.** One primary action per view. Progressive disclosure ("More"). No ad-like badges, mascots, streak flames or upsell cards.

## Tokens

All colours resolve per scheme with `light-dark()`; `color-scheme` follows the system, and `data-theme="light|dark"` on `<html>` overrides it (`src/lib/theme.ts`, key `mf:theme`). Tailwind names are the `--color-*` tokens without the prefix (`bg-surface`, `text-ink-2`, `border-line`).

### Canvas, surfaces, ink, lines

| Token | Light | Dark | Use |
|---|---|---|---|
| `bg` | `#f2f2f7` | `#000000` | Canvas (grouped background) |
| `surface` | `#ffffff` | `#1c1c1e` | Cards |
| `surface-2` | `#ececf1` | `#2c2c2e` | Chips, tracks, input fills, skeletons |
| `elevated` | `#f2f2f7` | `#1c1c1e` | Sheet background |
| `ink` | `#0b0b0f` | `#ffffff` | Primary text |
| `ink-2` | `#55555b` | `#aeaeb2` | Secondary text (6.6:1 on canvas light, 7.7:1 on card dark) |
| `ink-3` | `#6c6c71` | `#8e8e93` | Tertiary text and placeholders (4.7:1 minimum) |
| `line` | `#e3e3e8` | `#2f2f33` | Dividers |
| `line-strong` | `#c9c9cf` | `#48484c` | Outline strokes, Increase Contrast borders |
| `hairline` | `rgb(60 60 67 / 0.2)` | `rgb(84 84 88 / 0.55)` | Row separators, nav bottom edge (`hairline-b`) |
| `press` | `rgb(0 0 0 / 0.05)` | `rgb(255 255 255 / 0.07)` | Pressed/hover fill |
| `thumb` | `#ffffff` | `#636366` | Switch and segmented thumbs |
| `edge` | `rgb(0 0 0 / 0.06)` | `rgb(255 255 255 / 0.07)` | 0.5px card edge |

### Direction and status

| Token | Light | Dark | Use |
|---|---|---|---|
| `income` / `income-soft` | `#1f7a37` / `#e3f5e7` | `#32d74b` / `#11331a` | Income amounts (with "+") and their washes |
| `good` / `good-soft` | `#1f7a37` / `#e3f5e7` | `#32d74b` / `#11331a` | Status: on track |
| `warn` / `warn-soft` | `#a35a00` / `#fff1dc` | `#ffb340` / `#3a2706` | Status: close to limit |
| `bad` / `bad-soft` | `#d1242f` / `#fde7e8` | `#ff6961` / `#3d1416` | Status: over, overdue, destructive |
| `good-fill`, `warn-fill`, `bad-fill` | `#1f7a37`, `#a35a00`, `#d1242f` | same | Solid fills under white text (badges, swipe actions) |
| `toast` / `on-toast` | `rgb(28 28 30 / 0.92)` / `#ffffff` | `rgb(58 58 60 / 0.92)` / `#ffffff` | Toast pill (dark in both schemes) |

`bad` is for a real problem: over budget, overdue, a failed action, Delete. Never for ordinary spending, never for a negative balance on its own.

### Tints (brand, interactive)

`--tint` is text/icon colour, `--tint-fill` filled buttons and the `fab`, `--tint-soft` selected backgrounds and the Mac sidebar lens, `--on-tint` text on `tint-fill`. Applied by `setPrefs({ tint })` in `src/lib/prefs.ts` (per device, key `mf:prefs`); `index.html` sets it before first paint.

| `data-tint` | `--tint` L / D | `--tint-fill` L / D | `--tint-soft` L / D | `--on-tint` |
|---|---|---|---|---|
| `indigo` (default) | `#4f4bd0` / `#8d8aff` | `#5856d6` / `#5e5ce6` | `#ebeafc` / `#232147` | `#ffffff` |
| `blue` | `#0062d1` / `#4da3ff` | `#0a6be0` / `#0a6be0` | `#e3effd` / `#0b2746` | `#ffffff` |
| `mint` | `#0b7570` / `#4fd8cc` | `#0b7a75` / `#0b7a75` | `#dff3f1` / `#0b302d` | `#ffffff` |
| `ink` | `#0b0b0f` / `#ffffff` | `#0b0b0f` / `#ffffff` | `#ececf1` / `#2c2c2e` | `#ffffff` / `#0b0b0f` |

Never write `text-white` on `bg-tint-fill`; use `text-on-tint`. White on every `tint-fill` is at least 5:1 in both schemes (indigo 5.65 / 5.06, blue 5.0, mint 5.2); keep it that way when adding a tint.

### Atmosphere

`orb-mint` `#bdeee6`/`#0d3b36`, `orb-peach` `#ffd9bd`/`#3f2410`, `orb-lavender` `#d9d6ff`/`#23214d`, `orb-sky` `#c9e6ff`/`#0e2c47`, `orb-rose` `#ffd3dc`/`#401520` (light/dark). Only through the `ambient` utility (a static radial glow behind the top of a screen, `--amb-a` / `--amb-b` override it; defaults to the tint and mint). Never as text, control or card fills.

### Category palette (`data-c`)

Set `data-c="orange"` on an element (or use `<CategoryIcon color>`); descendants read four variables:

- `--c`: dots, bars, chart marks, plates (light / dark below).
- `--c-soft`: `color-mix(in oklab, var(--c) 16%, var(--color-surface))`, soft plates and washes.
- `--c-ink`: text on `--c-soft`. Light: `--c` mixed 62% with black; dark: 70% with white.
- `--c-on`: glyph or text on solid `--c`. `#ffffff` except where noted.

| `data-c` | `--c` light | `--c` dark | `--c-on` |
|---|---|---|---|
| `red` | `#ff3b30` | `#ff453a` | `#ffffff` |
| `orange` | `#ff9500` | `#ff9f0a` | `#ffffff` |
| `yellow` | `#ffcc00` | `#ffd60a` | `#3a2f00` |
| `green` | `#34c759` | `#30d158` | `#ffffff` |
| `mint` | `#00c7be` | `#63e6e2` | `#ffffff` light, `#00302d` dark |
| `teal` | `#30b0c7` | `#40cbe0` | `#ffffff` |
| `cyan` | `#32ade6` | `#64d2ff` | `#ffffff` light, `#002a3d` dark |
| `blue` | `#007aff` | `#0a84ff` | `#ffffff` |
| `indigo` | `#5856d6` | `#5e5ce6` | `#ffffff` |
| `purple` | `#af52de` | `#bf5af2` | `#ffffff` |
| `pink` | `#ff2d55` | `#ff375f` | `#ffffff` |
| `brown` | `#a2845e` | `#ac8e68` | `#ffffff` |
| `gray` | `#8e8e93` | `#98989d` | `#ffffff` |

These are the `ColorName` values in `core/types.ts` (`COLORS`). Rules: text on a category uses `--c-ink` over `--c-soft`, or `--c-on` over `--c`, never `--c` as text. The plate glyph is decorative (`aria-hidden`) and the category name always sits beside it, so identity never depends on the plate's own contrast (white on orange, green, mint, teal and cyan is only about 2.1 to 2.6:1). A category used as a chart series is always labelled or in a legend.

### Radii (concentric rule)

An inner radius is the outer radius minus the padding between them, so nested corners stay parallel: a 22px card with 8px padding holds a 14px element.

| Token | px | Use |
|---|---|---|
| `radius-xs` | 6 | Tags, tiny marks |
| `radius-sm` | 10 | Sidebar items, small controls |
| `radius-md` | 14 | Inner elements of a card, inputs |
| `radius-lg` | 18 | Large inner panels |
| `radius-card` | 22 | `card`, `card-flat`, grouped sections |
| `radius-hero` | 28 | The `hero` card |
| `radius-sheet` | 34 | Sheets |
| full | 9999 | Buttons, chips, capsule, `fab`, progress bars |

`<CategoryIcon>` plates use `size × 0.3` (a rounded square) or full for `round` (people, goals).

### Spacing and layout tokens

- `--spacing: 4px`: Tailwind steps (`p-4` = 16px).
- `--tabbar-h: 62px` (capsule and `fab` height), `--nav-h: 52px`.
- Safe areas: `--sat`, `--sab`, `--sal`, `--sar` (from `env(safe-area-inset-*)`).
- `--page-left: 260px` at ≥1024px (the Mac sidebar), 0 otherwise.
- `section-gap`: 1.75rem between grouped sections. `screen-bottom-pad`: `sab + tabbar-h + 40px` on phone, 56px on Mac, so the last row clears the capsule.
- Page gutter 16px on phone; cards `p-4` (`pad="md"`), hero `p-5`.

### Type

System fonts only; nothing downloads on Apple devices. `--font-sans` = `system-ui` (SF Pro), `--font-rounded` = `ui-rounded` (SF Rounded), `--font-display` = SF Pro Display, `--font-mono`. Weights: medium 500, semibold 600, bold 700.

iOS text styles (rem at the default size; touch devices set the root to Dynamic Type via `applyDynamicType()`, `--dynamic-type`, clamped 15 to 23px; Mac is 16px):

| Class | Size | Line height | Use |
|---|---|---|---|
| `text-large` | 2rem | 1.12 | Large nav title, `Amount size="large"` |
| `text-title1` | 1.65rem | 1.16 | Screen headlines |
| `text-title2` | 1.3rem | 1.22 | Section headlines |
| `text-title3` | 1.18rem | 1.26 | `Amount size="title"`, card titles |
| `text-headline` | 1rem | 1.32 | Row titles, buttons |
| `text-body` | 1rem | 1.32 | Body |
| `text-callout` | 0.941rem | 1.34 | Secondary body |
| `text-subhead` | 0.882rem | 1.34 | Card headings, captions under rows |
| `text-footnote` | 0.765rem | 1.38 | Eyebrows, footers |
| `text-caption` | 0.706rem | 1.33 | Chart labels |
| `text-caption2` | 0.647rem | 1.27 | Smallest (tab labels use fixed 10px) |

Three utilities carry the product's typography:

- `type-display`: SF Pro Display, 700, tracking -0.021em. Large titles, hero headlines, "Goal reached", empty-state titles.
- `num-money`: SF Rounded, tabular figures, tracking -0.01em. Every amount.
- `num-display`: SF Rounded, 600, tracking -0.035em, tabular. Hero and large amounts.

`.num` gives tabular figures to non-money numbers (dates, counts). `.eyebrow` is the small sentence-case muted label above a group (footnote size, 500, `ink-2`); no uppercase labels.

### Easings and springs

| Token | Value | Pair with | Use |
|---|---|---|---|
| `--ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` | 180 to 360ms | Default for small transitions |
| `--ease-out-expo` | `cubic-bezier(0.16, 1, 0.3, 1)` | 360 to 1200ms | Fills, rows opening, liquid level |
| `--ease-in-out` | `cubic-bezier(0.65, 0, 0.35, 1)` | 450 to 620ms | Theme cross-fade, the record flight |
| `--ease-ios` | `cubic-bezier(0.32, 0.72, 0, 1)` | 460 to 500ms | Pushes and sheets rising |
| `--ease-ios-in` | `cubic-bezier(0.32, 0, 0.67, 0)` | 180 to 260ms | Things leaving |
| `--ease-spring` | `linear()` sample, ~6% overshoot | **680ms** | Glass lens, rolling digits (720ms) |
| `--ease-spring-snappy` | `linear()` sample, no visible overshoot | **430ms** | Small thumbs, switch knob, press swell, toasts (400ms), pops |

Springs are only correct at their paired duration; changing the duration changes the feel, so pick the other token instead. In JS, `cssEase('--ease-ios')` (from `src/ui/Motion.tsx`) reads a token for `element.animate()`.

## Liquid glass

### Recipe (Safari-safe)

Safari draws no SVG refraction (`backdrop-filter: url()` is Chromium-only), so the effect is built from:

1. A translucent neutral fill (`--glass-fill`: `rgb(250 250 252 / 0.62)` light, `rgb(30 30 32 / 0.6)` dark; `--glass-fill-dense` at 0.8 / 0.78 over busy content).
2. `-webkit-backdrop-filter` and `backdrop-filter`: `blur(Npx) saturate(1.8)`, values **written out in full**: custom properties inside `-webkit-backdrop-filter` are unreliable in WebKit.
3. A 1px gradient **rim** cut out with a mask (`glass-rim::before`), brightest top-left, a faint glint bottom-right.
4. A soft specular **sheen** near the top (`glass-rim::after`, a radial gradient).
5. A hairline ring, a short inner shade at the bottom and a soft drop shadow.

Add `glass-rim` to a positioned element for the rim and sheen; give its content `position: relative` so it paints above them. `glass-rim` and `glass` are in `@layer components`, so a Tailwind utility on the same element still wins.

### Where real glass is allowed

| Chrome | Class | Blur | Notes |
|---|---|---|---|
| iPhone tab capsule | `tab-glass` (inside `tab-dock`) | `blur(16px) saturate(1.8) brightness(1.04)`, 0.86 in dark | One pane beside the nav (not around it: a `view-transition-name` ancestor is a backdrop root and leaves nothing to blur) |
| The + button | `fab` | `blur(14px) saturate(1.6)` | Tint-coloured glass, 62px circle, its own rim and sheen |
| Scrolled nav bar, sticky toolbar | `material` (+ `material-edge`) | `blur(20px) saturate(1.8)` | Transparent until the title collapses; see `Screen.tsx` |
| Mac sidebar | `side-glass` | `blur(24px) saturate(1.8)` | 260px column; its lens is solid `tint-soft` |
| Sheet headers, menus, popovers | `glass` (+ `glass-dense`, `glass-rim`) | `blur(18px) saturate(1.8)` | Defined in `glass.css`. Owner decision (2026-11-04): sheet headers are real glass; wiring it into `Sheet.tsx` is pending (HANDOFF.md) |
| Toasts | `glass` pill (owner decision 2026-11-04) | `blur(18px) saturate(1.8)` | Real glass; today `Toast.tsx` still uses the opaque `bg-toast` pill until the change lands. Counts toward the 3-layer budget while visible |

Never on: cards, rows, list backgrounds, keypad keys, chips, chart areas, the amount itself, repeated list items.

### The three-layer budget

Count only layers that are visible and unoccluded. A typical Home on iPhone is the tab capsule (1) + the `fab` (2) + the scrolled nav `material` (3): that is the whole budget. A menu or sheet header that would make a fourth must use `glass-dense` without blur (`backdrop-filter: none` and a solid-ish fill), or take over from the nav `material` while it is open. Mac: sidebar (1) + scrolled nav (2) + one popover (3). Verify with the Layers panel in Chromium, not by eye.

### Static glass for repeated elements

`glass-static`: a vertical white gradient (0.96 to 0.72 light; 0.12 to 0.06 dark), a 0.5px ring, an inset top highlight and an inset bottom shade, and no blur. Use it for keypad keys, category chips, the date/account/mode chips and segmented thumbs. Compose with `rounded-*`; the pressed state needs no extra markup.

### Press behaviour

- `glass-press`: swells to `scale(1.06)` on `:active` or `[data-pressed]` (iOS 26 "lift"), 160ms in, 430ms back on `--ease-spring-snappy`.
- `fab`: same swell to 1.08.
- `glass-static` fades in a brighter/darker overlay (`::after`, opacity 0 to 1, 60ms in, 220ms out). **Never animate the filter**; scale the element and fade a layer.
- Content-style buttons use `pressable`: `scale(0.97)` on `:active`, 90ms down, 220ms back.
- Reduce Motion removes the swell (`transform: none`).

### Fallbacks

- **Reduce Transparency / Increase Contrast** (`prefers-reduced-transparency: reduce`, `prefers-contrast: more`): `tab-glass`, `glass` and `side-glass` become a solid `surface` (sidebar: `bg`) with a 1px `line-strong` ring and no blur; the `fab` becomes a solid `tint-fill`; rims and sheens are hidden; the tab lens becomes `surface-2` with a ring; `glass-static` becomes solid `surface` with a ring; the scrolled nav `material` becomes solid `bg` with a `line-strong` hairline (index.css).
- **Forced colors**: `Canvas` background and a `CanvasText` border on `tab-glass`, `glass`, `side-glass` and `fab`; the lens becomes `Highlight` at 25%.
- **Reduce Motion**: no swell or lift; the lens uses `--ease-out` instead of the spring.

### Judging glass

**Judge blur in Chromium. Headless WebKit draws the tint but no blur**, so glass looks see-through in WebKit shots. Use the QA harness with `engine: 'chromium'` to judge blur, then WebKit for everything else (only WebKit renders SF Pro Rounded like iOS). Final glass check is on the real iPhone.

## Components

### `<Amount>` (`src/ui/Amount.tsx`)

The only way to put money on screen. Props: `value` (paise), `kind`, `size`, `fraction`, `compact`, `roll`, `tone`, `context`, `currency`, `className`.

| `kind` | Sign | Colour |
|---|---|---|
| `expense` | none (magnitude) | ink |
| `income` | "+" (always) | `income` green |
| `transfer` | none | `ink-2` |
| `neutral` | "−" when negative | ink (balances, totals) |

Pass the magnitude for expense/income/transfer; the kind decides the sign. `tone={false}` inherits the surrounding text colour (use on tinted or inverted backgrounds).

| `size` | Style | Use |
|---|---|---|
| `hero` | `num-display`, fluid: `clamp(2.75rem, 13vw, 3.5rem)` up to 7 characters, `clamp(2.25rem, 10.5vw, 3rem)` up to 10, `clamp(1.85rem, 8.5vw, 2.5rem)` beyond | The one hero number on a screen |
| `large` | `num-display text-large` | Section totals |
| `title` | `num-money text-title3`, semibold | Card figures |
| `body` | `num-money`, medium (default) | Rows |
| `inherit` | `num-money` only | Inside existing text |

Details: on `hero` and `large`, the currency symbol is 56% size raised (`align-[0.36em]`) and the paise are 50% size in `ink-2` raised; on smaller sizes they render at full size. `fraction="auto"` shows paise only when non-zero. `compact` renders ₹1.2L / ₹3.4Cr. `roll` turns the whole part into `RollingText` digits (columns that slide to the value, 720ms `--ease-spring`, clipped by a fading mask; the first render shows the value at once, only changes roll).

**Privacy mask**: when `usePrefs().hideAmounts` is on, the visual is the symbol plus `••••` and VoiceOver reads "Amount hidden". Do not leak amounts through `title`, `aria-label` or chart labels; use `useMoneyText()` for any plain-text amount (toasts, share text, chart labels), which masks too.

**VoiceOver**: the visual is `aria-hidden`; an `sr-only` span reads `spokenMoney` ("minus 240 rupees"), "plus " for income, and `, <context>` if given ("spent this month"). A row should still have its own label that includes category and date ("minus 240 rupees, Food, today").

### `CategoryIcon` (`src/ui/CategoryIcon.tsx`)

A glyph on a plate of the category's colour, iOS Settings style. Sizes `xs` 22, `sm` 30, `md` 36 (default), `lg` 44, `xl` 56. Default is a solid plate (`cat-plate`: `--c` background, `--c-on` filled glyph); `soft` uses `cat-plate-soft` (`--c-soft` and `--c-ink`, for quieter places such as chips and charts' legends); `round` makes a circle; `emoji` replaces the glyph (goals, people). Always `aria-hidden`: put the name beside it. Icon names map to Phosphor icons in `src/ui/icons.tsx` (`Glyph`, `iconFor`, `ICONS`, `ICON_GROUPS`); keep `core/defaults.ts` icon names in step with it.

### `Card` and `hero` (`src/ui/Card.tsx`)

`<Card>` is a solid `card` (22px radius, 0.5px edge, soft lift). `hero` prop swaps in the `hero` utility (28px radius, more lift): **one hero per screen**. `pad` is `none | sm | md | lg`. With `to` it is a link, with `onClick` a button, both `pressable`. `<CardHeader title trailing>` is a muted subhead row. `card-flat` (edge only) is for grouped lists (`Section` in `List.tsx`). Cards are never glass.

### `ProgressBar` and `Ring` (`src/ui/Progress.tsx`)

`ProgressBar`: `value` (0 to 1, clamped), `pace` (0 to 1, a thin 2px ink tick with a surface halo: "where spending should be by today"), `tone` (`tint | good | warn | bad | category`), `height` (default 8), `label`. It is a `role="progressbar"`; the fill is a full-width element translated (`m-fill`: 600ms `--ease-out-expo`, first fill 900ms from the left), starting empty for one frame. `category` tone reads `--c`, so wrap in `data-c`. **Status is never the bar alone**: print the word and an icon beside it (Under, Close, Over).

`Ring`: a stroked circle (`size` 56, `stroke` 6) whose dash offset follows the value (`m-ring`, 900ms expo), children centred. For goals and small summaries.

### `LiquidFill` (`src/ui/fx/LiquidFill.tsx`)

A goal's jar: `--c-soft` background, `--c` liquid, two waves (3.2s forward at full opacity; 4.6s reverse at 45%) sliding inside the clip, `shape="circle" | "jar"`. The level is a transform (`m-liquid-level`, 1200ms expo); waves are `m-liquid-wave` strips three jars wide. These are the only looping animations in the app, and they stand still under Reduce Motion. Pass `label` for an accessible name; otherwise it is `aria-hidden`.

### `Bloom` (`src/ui/fx/Bloom.tsx`)

Goal reached. 16 soft particles by default (`count`, `radius` 96px) in the goal colour on the golden angle (stable between renders), sizes 6 to 12px, each 820 to 980ms on `--ease-out-expo`, staggered 0 to 66ms, with a 1100ms radial halo behind. Remount with a new `trigger` to replay. Renders nothing under Reduce Motion. Place inside a relatively positioned box around the jar or ring.

### `flyTo` (`src/ui/fx/flyTo.ts`)

The record flight. `flyTo({ from, to, label, color, income })`: `from` is a `DOMRect` (the Save button, read before the sheet closes); `to` lists `data-fly` names in order of preference, and the first visible one wins (elements inside `[data-role="under"]` or `"hidden"` route pages are skipped). Returns a promise that resolves on landing; it also resolves at once when there is no visible target or under Reduce Motion. Mark destinations with `data-fly="<name>"` (for example the Home hero total and the Activity tab; names are chosen by the screens that host them). Persist first, animate after: never delay the store write for the animation.

### `RollingText` (`src/ui/fx/RollingAmount.tsx`)

The digit-roller `Amount` uses for `roll`. Each digit is a clipped 0 to 9 column; cells are keyed from the right, so units stay units when a number gains a digit. Aria-hidden: pair with an accessible label. Use it directly for non-money numbers that should roll (a count of days).

### Tab capsule and the `fab` (iPhone)

Two separate floating pieces, as in the iOS 26 tab-bar-accessory pattern: the capsule (Home, Activity, Plan, Insights, People; defined by `PHONE_SECTIONS` in `src/app/sections.ts`) and the 62px `fab` beside it. Classes: `tab-dock` (tokens), `tab-glass` (the one pane), `tab-bar` (the nav; `overflow: clip` trims the lens's overshoot), `tab-lens` (a lighter glass drop behind the current tab, springs 680ms `--ease-spring`, squashes and stretches via Web Animations, follows a dragged finger, lifts to 1.08 when held), `tab-link`, `tab-icon` (regular and filled glyphs cross-fade in a shared grid cell), `tab-label` (10px, 600), `tab-badge` (8px dot, `bad-fill`, for the review inbox, with a surface-coloured ring). Current icon and label take `--tint`; others `ink-2`. Geometry comes from `useTabLens.ts`. The `fab` is the primary action on every tab: it opens Quick Add.

### Mac sidebar

260px `side-glass` column with the five sections plus Accounts and Settings (`MAC_SECTIONS`), keyboard shortcuts ⌘N add, ⌘F search, ⌘1 to ⌘5 sections. The current item sits under `side-lens` (38px tall, 10px radius, solid `tint-soft`) that slides on 430ms `--ease-spring-snappy`. The page offset is `--page-left: 260px`. On wide windows a detail **inspector** column (transaction detail) sits to the right of the content; it is solid, not glass.

### Sheets and toasts

`Sheet` (`src/ui/Sheet.tsx`): a native `<dialog>`; `size="auto" | "large"`; header with `leading` (Cancel), `title`, `trailing` (the one primary action as `SheetButton`); radius 34, floats 16px above the bottom. It rises 480ms on `--ease-ios`, closes in 260ms on `--ease-ios-in`, follows a finger dragged down from the grabber (dismiss past 120px or a 0.65 px/ms flick, otherwise 430ms spring back, rubber-band 4% when dragged up). On the Mac it scales in over 300ms and out in 160ms. The scrim has no blur. `ActionSheet` confirms destructive actions.

`toast(message, { action, tone, icon, duration })` (`src/ui/Toast.tsx`): a dark pill with a drawn check; `tone: 'error'` warns, `'info'` has no icon; at most 3 stack. With an `action` ({ label: 'Undo', run }) it stays 5s, otherwise 3s. While a sheet is open toasts render inside it, at the top. Every delete and every completion toast offers **Undo**; Undo is `restore(table, id)` with the timestamp-matched children.

### Other kit pieces

`Screen` (large collapsing title, inline title on detail screens, `back` / `backTo`, `toolbar`; the nav goes `material` once scrolled), `Section` / `Row` / `FieldRow` (inset grouped lists), `Switch`, `Segmented` (thumb is a `Lens`), `Stepper`, `CommitInput`, `TextField`, `SwipeRow` (76px threshold, `motion` drag), `Button` (`primary` tint pill, `tinted` outline, `gray`, `plain`, `destructive`; sizes `lg` 52px, `md` 44px, `sm` 32px with an enlarged hit area), `IconButton`, `Collapse`, `Swap`, `Burst`, `DrawCheck`, `AnimatedNumber`. All of them use `haptic(kind)` from `src/lib/haptics.ts` (which honours the haptics preference); `src/lib/device.ts` keeps only the raw tick it wraps.

## Layout and ergonomics

- **Bottom 40% of the screen** holds everything frequent: the capsule, the `fab`, the Quick Add keypad (it fills the bottom third), the Save button, category chips. Primary actions are reachable with the right thumb; destructive actions sit apart from Save.
- **44pt minimum targets** (`before:` hit-area trick on small controls). Keypad keys are larger than 44.
- **Safe areas**: use `--sat` / `--sab`; the capsule floats `sab` above the bottom; scrollable screens end with `screen-bottom-pad`.
- **iPhone**: 375px (SE) to 440px (Max). **Mac**: sidebar from 1024px (260px) + content (max width by `Screen width`) + optional inspector; keyboard first (Tab order, visible `:focus-visible` ring in `--tint`, Esc closes sheets, Return saves).
- Dynamic Type 15 to 23px root; layouts must hold at XXXL: rows wrap (never truncate an amount), the hero `Amount` is fluid, chips scroll horizontally.
- Mac and iPhone share components; only chrome differs.

## Motion catalogue

Everything animates `transform` and `opacity`, apart from two tiny, isolated exceptions: `stroke-dashoffset` (drawn check, line charts) and `grid-template-rows` (rows opening, which must reflow what is below). Classes live in `src/styles/motion.css`. Under Reduce Motion the global rule at the bottom of `index.css` cuts every animation and transition to 0.01ms (events still fire), `Bloom` and `flyTo` skip themselves, and loops run once.

| Class | Duration, easing | What it is for |
|---|---|---|
| `m-swap` | 320ms `--ease-out` | Incoming content scales 0.82 and fades in (a control's content changes) |
| `m-burst` | 650ms `--ease-out` | A ring grows 0.7 to 1.9 and fades: confirms a tick or a mark |
| `m-draw` | 420ms `--ease-out` | A drawn check (path `pathLength=1`, dash `1 2`) |
| `m-check-pop` / `m-check-path` | 380ms / 300ms `--ease-out` | A tick box pops 0.8 to 1.08 to 1 and its check draws or fades (Chalk's `Check3`; not copied yet, the lead adds it when a screen needs it) |
| `m-collapse`, `m-collapse-box`, `m-collapse-in`, `m-collapse-out` | in 360ms `--ease-out-expo` + 240ms fade (60ms delay); out 320ms + 160ms fade | Rows open and close by grid rows (a new transaction row, a deleted row leaving) |
| `m-toast-in` / `m-toast-out` | 400ms `--ease-spring-snappy` + 200ms fade / 180ms `--ease-ios-in` | Toast rises from `--m-from` (22px) with scale 0.94, leaves to `--m-to` (10px) |
| `m-pop-in` / `m-pop-out` | 430ms `--ease-spring-snappy` / 180ms `--ease-ios-in` | Something appears by scaling up from 0.85 (a receipt thumbnail) |
| `m-pop` | 360ms `--ease-out` | A chosen label pops 0.9 to 1.06 to 1 |
| `m-lens` | 430ms `--ease-spring-snappy` | One sliding highlight (`Lens`): segmented thumb, chips |
| `m-progress` / `m-fill` | 600ms `--ease-out-expo`; first fill 1100ms / 900ms | Progress fills slide in once, then follow the value |
| `m-ring` | 900ms `--ease-out-expo` | Ring dash offset follows the value |
| `m-knob` | 430ms `--ease-spring-snappy` | Switch knob |
| `m-period` | 260ms `--ease-out` | A new period (month header) slides 24px from the side it came from (`--m-dir`) |
| `m-roll`, `m-roll-cell`, `m-roll-col` | 720ms `--ease-spring` | Rolling digits |
| `m-wash` | 1400ms `--ease-out`, 120ms delay | A brief category-colour glow (18%) behind a just-added row |
| `m-nudge` | 520ms `--ease-out` | One soft pulse (scale 1.035) when a threshold is crossed (budget at 80%) |
| `m-land` | 460ms `--ease-spring-snappy` | The target bumps 1.045 as the flight pill lands (added by `flyTo`) |
| `m-liquid-level` / `m-liquid-wave` / `m-liquid-wave-2` | 1200ms expo / 3.2s linear loop / 4.6s reverse loop | `LiquidFill` |
| `m-bloom`, `m-halo` | 820 to 980ms `--ease-out-expo`; 1100ms `--ease-out` | Goal-reached particles and glow |
| `m-bar` | 640ms `--ease-out-expo`, `calc(var(--i) * 20ms)` stagger | Bars grow up from the baseline (`grow-up`) |
| `m-line` | 900ms `--ease-out` | A line chart draws (`pathLength=1`) |

Also in `index.css`: `pressable` (scale 0.97), `rise`, `fade-in`, `grow-up`, `live-dot`, `skeleton` (1.4s shimmer; use for loading, not spinners). Screen transitions and the edge swipe come from `src/app/RouteStack.tsx` and `useEdgeSwipe.ts` (push 460ms `--ease-ios`, old screen drifts -30% under a dim; Mac 220ms settle; tabs switch instantly).

## Signature motion

### The record flight ("money follows")

The brand's signature. After Save in Quick Add:

1. **0ms** Save presses (`pressable`); `haptic('success')`. The store write happens now, not after the animation.
2. **0 to 260ms** The sheet closes (`--ease-ios-in`). The Save button's rect was captured first and passed as `from`.
3. **From close, 620ms** A pill on the category's soft plate with its ink text (AA for every colour) (`−₹240 · Food`, label from `useMoneyText()`) flies from Save along a quadratic arc to the destination: the Home hero total (`data-fly`) if Home is visible, else the Activity tab. It pops in (0.86 to 1.06), holds, then shrinks to about 0.38 and fades over the last 18%. `--ease-in-out`, `z-index: 80`, aria-hidden. Spending swings over the top (control point 90px above); **income rises steeper (140px) as a green `+₹5,000` pill** (`good-fill` background) into the balance.
4. **On landing** The target gets `m-land` (460ms bump). The destination `<Amount roll>` digits roll (720ms spring). The new row opens with `m-collapse-in` and `m-wash` in the category colour. The category's `ProgressBar` ticks (600ms), and at 80% crossing it gets one `m-nudge` and moves to the warn state. A toast offers Undo.
5. **Reduce Motion**: no pill (`flyTo` resolves at once); the toast, the row's wash and the changed number carry the feedback; numbers render static.

### Goal reached

Plays once per goal (`goals.celebrated_at` records it). The jar's `LiquidFill` rises to full (1200ms) and the `Ring` closes (900ms); `Bloom` radiates in the goal colour with its halo (about 1s); a `DrawCheck` draws; "Goal reached" appears in `type-display`; `haptic('success')`. No confetti, no points. Milestones at 25, 50 and 75% only give the ring a soft glow (`m-nudge`). Reduce Motion: crossfade to the full state plus the toast and the check.

### Smaller moments

- A budget crossing 80%: one `m-nudge` pulse, then the warn state with icon and word; at 100% `haptic('warning')`.
- Settling up: the balance rolls to ₹0, a check draws on the avatar (`DrawCheck`), the row leaves with `m-collapse-out`.
- Charts draw in once (`m-line`, `m-bar` staggered 20ms) and scrub with `haptic('tick')`.
- The month header swipes (`m-period`) and its numbers roll.
- The tab lens springs, squashes and stretches.
- Quick Add digits: keypad keys press with `glass-press`; a key tap is `haptic('tick')`.

## Charts (wave F)

- **Geometry**: `d3-scale`, `d3-shape`, `d3-sankey` for math only; draw hand-built SVG. No chart library. Components live in `src/ui/charts/*` (planned: `Donut`, `Bars`, `StackedBars`, `Line`/`Area`, `Sankey`, `Heatmap`, `Sparkline`).
- **Colour by category** with `data-c` and `--c`; the same category has the same colour everywhere. Income uses `income` green, transfers `ink-2`. Never red for spending. Non-category series use the tint at different opacities, not new hues.
- **Draw in once** on first appearance (bars `m-bar` with `--i`, lines `m-line`); data changes interpolate with transform, no re-draw. Under Reduce Motion they render drawn.
- **Scrub**: pointer drag along the x-axis (`touch-action: pan-y` so vertical scroll still works) moves a rule and a readout above the chart; fire `haptic('tick')` on each new point (the wrapper already throttles to 35ms). The readout is a solid card or inline text, not glass.
- **Accessible**: each chart is `role="img"` with an `aria-label` summary ("Food was 34% of spending, ₹8,420 of ₹24,800, up ₹1,240 on your usual"), plus a **Show as table** toggle that swaps in a real `<table>` of the same numbers. Amounts in labels use `useMoneyText()` so Hide amounts masks them.
- **Quiet**: direct labels over legends where there is room, few gridlines in `line`, `text-caption` labels in `ink-2`, tabular figures, no 3D, no gradients on data.
- **Empty and thin data**: a one-line state with a real count ("Needs 2 weeks of spending"), never an empty axis.
- Large charts on the Mac can use more width; never a second hero.

## Accessibility checklist

- Contrast WCAG 2.2 AA in light and dark: text 4.5:1 (`ink-2` and `ink-3` are tuned for it on canvas and card), large text and UI 3:1. Check any new colour pairing, especially white on a tint or category fill.
- Dynamic Type up to XXXL; nothing truncates an amount; layouts reflow instead of clipping.
- VoiceOver: amounts via `<Amount>`; rows labelled "minus 240 rupees, Food, today"; the tab capsule uses `aria-current`; icon-only buttons have `aria-label`; decorative icons and plates are `aria-hidden`; sheets are labelled dialogs.
- Charts: summary label plus **Show as table**.
- Never colour alone: status is icon + word; direction has "+"; selected has a check or weight, not just a tint.
- Reduce Motion: flights and blooms become a crossfade plus a toast; numbers static; no looping decoration.
- Reduce Transparency and Increase Contrast: glass becomes solid with a hairline; forced-colors fall back to system colours.
- Hide amounts masks everywhere, including toasts, chart labels, share text and document titles.
- Targets at least 44pt; destructive actions apart from Save and confirmed or undoable.
- Full keyboard support on Mac: visible focus ring, logical order, shortcuts, Esc and Return in sheets.
- Haptics are an extra, never the only feedback.

## Do / don't

- **Do** use `<Amount>` for every money value and `useMoneyText()` for plain text.
- **Do** keep one primary action per view (tint pill or `fab`) and one hero card per screen.
- **Do** let the category colour be the only hue on a row.
- **Do** give every action feedback: a toast with Undo, a row wash, a number that rolls.
- **Do** use `glass-static` for anything repeated and solid cards for content.
- **Do** write sentence case, specific copy with real numbers.
- **Don't** put `backdrop-filter` on a card, row, key, chip, chart or list item, or exceed three real-glass layers.
- **Don't** animate `filter`, `backdrop-filter`, `box-shadow`, `width`/`height` or use `motion`'s `layout`/`layoutId`. Prefer a CSS class or `element.animate()` over the `motion` library for anything that isn't a drag.
- **Don't** use red for ordinary spending, `text-white` on `bg-tint-fill`, or a category colour as text.
- **Don't** add badges, mascots, streaks, confetti, points, gradient text, side-stripe borders, uppercase eyebrows, emoji or exclamation marks.
- **Don't** format money by hand, use floats, or hard-code a hue where a token exists.
- **Don't** add a full-screen blur behind anything, or a second `backdrop-filter` to a bar.
- **Don't** make a feature that works only with a haptic or an animation.
