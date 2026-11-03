// The navigation model, like a UITabBarController of UINavigationControllers: every section
// (iPhone tab, Mac sidebar item) keeps its own stack of screens and where each was scrolled.
//
// The browser history stays linear and is only the transport: every navigation lands here as an
// "arrival" plus the intent the app labelled it with (`setNav` in src/lib/nav.ts), and `arrive`
// works out which stack it belongs to and how the screen should change. Pure, so it's unit-tested
// (tests/nav-model.test.ts); RouteStack renders it and useBack asks it where Back goes.

import type { Location } from 'react-router';
import { isSectionRoot, sectionOf, sectionsFor } from './sections';

export type NavKind = 'push' | 'pop' | 'tab' | 'swipe';

/** What the app said about a navigation before making it. `swipe` is a Back the edge swipe already animated. */
export interface Intent {
  kind: NavKind;
  /** For `tab`: the section to show. */
  tab?: number;
}

export interface Entry {
  /** Stable page identity: the React key of the screen, kept across Back and tab switches. */
  id: string;
  location: Location;
  /** `history.state.idx` the entry was last shown at (-1 for a parent made up for a deep link). */
  idx: number;
  /** Window scroll offset when the screen was last left. */
  scrollY: number;
  /** A parent screen made up from the screen's `backTo`, for a screen opened straight from outside. */
  synthetic?: boolean;
}

export interface Model {
  desktop: boolean;
  /** The section on screen. */
  tab: number;
  stacks: Entry[][];
}

export interface Arrival {
  location: Location;
  /** `history.state.idx`. */
  idx: number;
  navigationType: 'POP' | 'PUSH' | 'REPLACE';
}

/** How the screen changes: a push or pop slide, or straight to the new screen (tabs, deep links, a swipe that already moved it). */
export type Motion = 'push' | 'pop' | 'none';

export interface Step {
  model: Model;
  motion: Motion;
  /** The screen that was showing (null on the first arrival). */
  from: Entry | null;
  /** The screen to show. Same `id` as `from` when only the query changed. */
  to: Entry;
}

const sameScreen = (e: Entry, l: Pick<Location, 'pathname' | 'search'>) => e.location.pathname === l.pathname && e.location.search === l.search;

export const topOf = (m: Model): Entry => {
  const s = m.stacks[m.tab];
  return s[s.length - 1];
};

/** The screen under the current one in its stack: where Back goes. */
export const parentOf = (m: Model): Entry | null => {
  const s = m.stacks[m.tab];
  return s.length > 1 ? s[s.length - 2] : null;
};

export function arrive(prev: Model | null, at: Arrival, intent: Intent | null, scrollY: number, newId: () => string, desktop: boolean): Step {
  const { location } = at;
  const fresh = (): Entry => ({ id: newId(), location, idx: at.idx, scrollY: 0 });
  /** The same screen, now shown by this history entry. */
  const reseat = (e: Entry): Entry => ({ ...e, location, idx: at.idx, synthetic: false });
  const count = sectionsFor(desktop).length;

  // First screen, or the layout switched between iPhone and Mac (different sections): start over from here.
  if (!prev || prev.desktop !== desktop) {
    const top = prev ? topOf(prev) : null;
    const to = top && sameScreen(top, location) ? reseat(top) : fresh();
    const tab = sectionOf(location.pathname, desktop);
    const stacks: Entry[][] = Array.from({ length: count }, () => []);
    stacks[tab] = [to];
    return { model: { desktop, tab, stacks }, motion: 'none', from: null, to };
  }

  const stacks = prev.stacks.map((s) => s.slice());
  let tab = prev.tab;
  const cur = stacks[tab];
  // Remember where the screen we're leaving was scrolled, for when it comes back.
  const from: Entry = { ...cur[cur.length - 1], scrollY };
  cur[cur.length - 1] = from;
  const done = (motion: Motion, to: Entry): Step => ({ model: { desktop, tab, stacks }, motion, from, to });
  const kind = intent?.kind ?? null;

  // Still the same screen (a Back from a page outside the stack, like a share preview, lands on the screen that opened it).
  if (kind !== 'tab' && sameScreen(from, location)) {
    const to = reseat(from);
    cur[cur.length - 1] = to;
    return done('none', to);
  }

  // A tab: that section's stack as it was left, or its root when the tab asked for one.
  if (kind === 'tab') {
    tab = intent?.tab ?? sectionOf(location.pathname, desktop);
    const s = stacks[tab];
    const i = findLast(s, (e) => sameScreen(e, location));
    if (i >= 0) {
      s.length = i + 1;
      s[i] = reseat(s[i]);
      return done('none', s[i]);
    }
    stacks[tab] = [fresh()];
    return done('none', stacks[tab][0]);
  }

  // Back: down this stack to the screen asked for (a history Back names it by key).
  if (kind === 'pop' || kind === 'swipe' || (kind === null && at.navigationType === 'POP')) {
    const below = cur.slice(0, -1);
    let i = at.navigationType === 'POP' ? below.findIndex((e) => e.location.key === location.key && !e.synthetic) : -1;
    if (i < 0 && kind) i = findLast(below, (e) => sameScreen(e, location));
    if (i >= 0) {
      const to = reseat(cur[i]);
      stacks[tab] = [...cur.slice(0, i), to];
      return done(kind === 'swipe' ? 'none' : 'pop', to);
    }
    if (kind) {
      // Back from the first screen of a stack (a deep link): its fallback takes its place.
      const to = fresh();
      cur[cur.length - 1] = to;
      return done(kind === 'swipe' ? 'none' : 'pop', to);
    }
    // An unlabelled history move to a screen in another section (the browser's own Back button).
    for (let t = 0; t < stacks.length; t++) {
      const j = stacks[t].findIndex((e) => e.location.key === location.key && !e.synthetic);
      if (j < 0) continue;
      tab = t;
      stacks[t] = [...stacks[t].slice(0, j), reseat(stacks[t][j])];
      return done('none', stacks[t][j]);
    }
    // Unknown: handled as an arrival from outside, below.
  }

  // The same screen with a new query (a filter, a period): nothing moves.
  if (from.location.pathname === location.pathname) {
    const to = reseat(from);
    cur[cur.length - 1] = to;
    return done('none', to);
  }

  if (kind === 'push') {
    const to = fresh();
    if (at.navigationType === 'REPLACE') cur[cur.length - 1] = to;
    else cur.push(to);
    return done('push', to);
  }

  // From outside (a notification tap, a link nobody labelled): the section the screen belongs to.
  const t = sectionOf(location.pathname, desktop);
  const to = fresh();
  if (at.navigationType === 'REPLACE' && t === tab) {
    cur[cur.length - 1] = to;
    return done('none', to);
  }
  tab = t;
  if (isSectionRoot(location.pathname, desktop) || !stacks[t].length) stacks[t] = [to];
  else stacks[t].push(to);
  return done('none', to);
}

/**
 * A screen opened straight from outside has nothing under it. Give it the parent its Back button
 * goes to (its `backTo`), so Back and the edge swipe reveal a real screen, like iOS.
 */
export function withParent(m: Model, id: string, backTo: string, newId: () => string): Model {
  const s = m.stacks[m.tab];
  if (s.length !== 1 || s[0].id !== id) return m;
  const url = new URL(backTo, 'http://mf.local');
  if (url.pathname === s[0].location.pathname && url.search === s[0].location.search) return m;
  const parent: Entry = {
    id: newId(),
    location: { pathname: url.pathname, search: url.search, hash: '', state: null, key: `parent-${id}` },
    idx: -1,
    scrollY: 0,
    synthetic: true,
  };
  const stacks = m.stacks.slice();
  stacks[m.tab] = [parent, s[0]];
  return { ...m, stacks };
}

/** Every entry in every stack, current section first. */
export function allEntries(m: Model): Entry[] {
  return [m.stacks[m.tab], ...m.stacks.filter((_, i) => i !== m.tab)].flat();
}

function findLast<T>(a: T[], f: (x: T) => boolean): number {
  for (let i = a.length - 1; i >= 0; i--) if (f(a[i])) return i;
  return -1;
}
