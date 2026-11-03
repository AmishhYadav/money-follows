// Which top-level section (iPhone tab, Mac sidebar item) a route belongs to when nothing else says.
// A screen pushed from a tab stays in that tab's stack (see navModel.ts); this mapping is only for
// the first screen, deep links and anything that arrives from outside (a notification tap).

export interface Section {
  /** The section's root screen. */
  root: string;
  match: (path: string) => boolean;
}

const starts = (p: string, ...prefixes: string[]) => prefixes.some((x) => p === x || p.startsWith(`${x}/`));

const home: Section = { root: '/', match: (p) => p === '/' };
const activity: Section = { root: '/activity', match: (p) => starts(p, '/activity', '/txn', '/search', '/inbox', '/deleted') };
const plan: Section = { root: '/plan', match: (p) => starts(p, '/plan', '/budgets', '/bills', '/goals', '/loans', '/recurring') };
const insights: Section = { root: '/insights', match: (p) => starts(p, '/insights', '/recap', '/year') };
const people: Section = { root: '/people', match: (p) => starts(p, '/people', '/groups', '/settle') };
const accounts: Section = { root: '/accounts', match: (p) => starts(p, '/accounts', '/networth') };
const settings: Section = { root: '/settings', match: (p) => starts(p, '/settings') };

/** iPhone: the five tabs. Accounts and Settings open from Home. */
export const PHONE_SECTIONS: Section[] = [home, activity, plan, insights, people];
/** Mac: the sidebar has room for Accounts and Settings too. */
export const MAC_SECTIONS: Section[] = [home, activity, plan, insights, people, accounts, settings];

export const sectionsFor = (desktop: boolean) => (desktop ? MAC_SECTIONS : PHONE_SECTIONS);

/** The section a path belongs to on its own; anything unclaimed (Accounts, Settings on iPhone) is Home's. */
export function sectionOf(pathname: string, desktop: boolean): number {
  const i = sectionsFor(desktop).findIndex((s) => s.match(pathname));
  return i < 0 ? 0 : i;
}

export function isSectionRoot(pathname: string, desktop: boolean): boolean {
  return sectionsFor(desktop).some((s) => s.root === pathname);
}
