// The navigation model as RouteStack last committed it, for the pieces outside the page tree that
// need it: the tab bar and sidebar (which section is lit, where a tab goes), useBack (where Back
// goes) and Screen (the back button's label). RouteStack is the only writer.

import { useSyncExternalStore } from 'react';
import type { Intent, Model } from './navModel';

let model: Model | null = null;
const listeners = new Set<() => void>();

export function publishModel(next: Model) {
  if (next === model) return;
  model = next;
  for (const l of listeners) l();
}

export const getModel = () => model;

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useNavModel(): Model | null {
  return useSyncExternalStore(subscribe, getModel, getModel);
}

// ─── Intent: what the next navigation is (push, Back, tab), set just before it happens ───

let intentTab: number | undefined;

/**
 * Label the navigation about to happen. The kind also lands on `<html data-nav>`, which a few
 * screens set directly for a push; `tab` carries the section a tab press goes to.
 */
export function setIntent(intent: Intent) {
  document.documentElement.dataset.nav = intent.kind;
  intentTab = intent.tab;
}

export function readIntent(): Intent | null {
  const kind = document.documentElement.dataset.nav;
  if (kind === 'push' || kind === 'pop' || kind === 'tab' || kind === 'swipe') return { kind, tab: kind === 'tab' ? intentTab : undefined };
  return null;
}

/** A label is for one navigation only: a later Back gesture or a notification tap must not reuse it. */
export function clearIntent() {
  delete document.documentElement.dataset.nav;
  intentTab = undefined;
}

// ─── What each screen told us about itself (Screen reports it) ───

const titles = new Map<string, string>();

/** Screen reports what other screens' back buttons call it. */
export function setPageTitle(id: string, title: string) {
  if (titles.get(id) === title) return;
  titles.set(id, title);
  for (const l of listeners) l();
}

export const forgetPage = (id: string) => titles.delete(id);

/** The title of the screen under `id` in its stack (what its back button says), if that screen has reported one. */
function parentTitle(id: string): string | undefined {
  if (!model) return undefined;
  for (const s of model.stacks) {
    const i = s.findIndex((e) => e.id === id);
    if (i > 0) return titles.get(s[i - 1].id);
    if (i === 0) return undefined;
  }
  return undefined;
}

export function useParentTitle(id: string | undefined): string | undefined {
  return useSyncExternalStore(
    subscribe,
    () => (id ? parentTitle(id) : undefined),
    () => undefined,
  );
}
