import { describe, expect, it } from 'vitest';
import { arrive, parentOf, topOf, withParent, type Intent, type Model, type Step } from '@/app/navModel';

let n = 0;
const newId = () => `p${++n}`;
let idx = 0;
let keyN = 0;

function loc(path: string) {
  const url = new URL(path, 'http://x');
  return { pathname: url.pathname, search: url.search, hash: '', state: null, key: `k${++keyN}` };
}

/** Drive the model like the router would: each call is one navigation. */
function go(m: Model | null, path: string, intent: Intent | null, opts: { type?: 'PUSH' | 'REPLACE'; scrollY?: number } = {}): Step {
  const type = opts.type ?? 'PUSH';
  if (type === 'PUSH' && m) idx++;
  return arrive(m, { location: loc(path), idx, navigationType: type }, intent, opts.scrollY ?? 0, newId, false);
}

/** A history Back to an earlier location (by key), as navigate(-1) does. */
function historyBack(m: Model, to: { key: string; pathname: string; search: string }, intent: Intent | null): Step {
  idx--;
  return arrive(m, { location: { ...to, hash: '', state: null }, idx, navigationType: 'POP' }, intent, 0, newId, false);
}

const paths = (m: Model, t = m.tab) => m.stacks[t].map((e) => e.location.pathname + e.location.search);

describe('nav model', () => {
  it('starts in the section the first screen belongs to', () => {
    const s = go(null, '/goals/g1', null);
    expect(s.model.tab).toBe(2);
    expect(paths(s.model)).toEqual(['/goals/g1']);
    expect(s.motion).toBe('none');
  });

  it('pushes onto the current tab, even a screen another tab owns (iOS keeps the tab lit)', () => {
    let s = go(null, '/', null);
    s = go(s.model, '/goals/g1', { kind: 'push' });
    expect(s.motion).toBe('push');
    expect(s.model.tab).toBe(0);
    expect(paths(s.model)).toEqual(['/', '/goals/g1']);
  });

  it('remembers scroll for the screen it leaves and brings it back on Back', () => {
    let s = go(null, '/', null);
    const today = s.to;
    s = go(s.model, '/settings', { kind: 'push' }, { scrollY: 640 });
    s = historyBack(s.model, today.location, { kind: 'pop' });
    expect(s.motion).toBe('pop');
    expect(s.to.id).toBe(today.id);
    expect(s.to.scrollY).toBe(640);
    expect(paths(s.model)).toEqual(['/']);
  });

  it('keeps each tab stack and its scroll across tab switches', () => {
    let s = go(null, '/', null);
    s = go(s.model, '/plan', { kind: 'tab', tab: 2 }, { scrollY: 120 });
    const plan = s.to;
    s = go(s.model, '/goals/g1', { kind: 'push' }, { scrollY: 300 });
    const goal = s.to;
    s = go(s.model, '/', { kind: 'tab', tab: 0 }, { scrollY: 900 });
    expect(s.model.tab).toBe(0);
    expect(s.to.scrollY).toBe(120); // where Home was left
    // Back to Plan: the goal screen it was on, scrolled where it was, with the list under it.
    s = go(s.model, '/goals/g1', { kind: 'tab', tab: 2 });
    expect(s.motion).toBe('none');
    expect(s.to.id).toBe(goal.id);
    expect(s.to.scrollY).toBe(900);
    expect(parentOf(s.model)?.id).toBe(plan.id);
    expect(parentOf(s.model)?.scrollY).toBe(300);
  });

  it('Back after a tab switch goes down the stack by path (history is interleaved)', () => {
    let s = go(null, '/plan', null);
    const list = s.to;
    s = go(s.model, '/goals/g1', { kind: 'push' });
    s = go(s.model, '/', { kind: 'tab', tab: 0 });
    s = go(s.model, '/goals/g1', { kind: 'tab', tab: 2 });
    s = go(s.model, '/plan', { kind: 'pop' }, { type: 'REPLACE' });
    expect(s.motion).toBe('pop');
    expect(s.to.id).toBe(list.id);
    expect(paths(s.model)).toEqual(['/plan']);
  });

  it('pressing the lit tab when deep pops to its first screen', () => {
    let s = go(null, '/', null);
    const today = s.to;
    s = go(s.model, '/settings', { kind: 'push' });
    s = go(s.model, '/settings/categories', { kind: 'push' });
    s = go(s.model, '/', { kind: 'pop' }, { type: 'REPLACE' });
    expect(s.to.id).toBe(today.id);
    expect(paths(s.model)).toEqual(['/']);
  });

  it('a query change keeps the same screen', () => {
    let s = go(null, '/activity', null);
    const list = s.to;
    s = go(s.model, '/activity?filter=upi', null, { type: 'REPLACE' });
    expect(s.to.id).toBe(list.id);
    expect(s.motion).toBe('none');
    expect(paths(s.model)).toEqual(['/activity?filter=upi']);
  });

  it('a push that replaces swaps the top screen', () => {
    let s = go(null, '/settings', null);
    s = go(s.model, '/settings/categories', { kind: 'push' });
    s = go(s.model, '/settings/categories/new', { kind: 'push' });
    s = go(s.model, '/settings/categories/abc', { kind: 'push' }, { type: 'REPLACE' });
    expect(paths(s.model)).toEqual(['/settings', '/settings/categories', '/settings/categories/abc']);
  });

  it('a notification tap goes to the section that owns the screen', () => {
    let s = go(null, '/activity', null);
    s = go(s.model, '/goals/g1', null);
    expect(s.model.tab).toBe(2);
    expect(s.motion).toBe('none');
    // and a root resets that section
    s = go(s.model, '/', null);
    expect(s.model.tab).toBe(0);
    expect(paths(s.model)).toEqual(['/']);
    expect(paths(s.model, 1)).toEqual(['/activity']);
  });

  it('a swipe Back lands without another slide', () => {
    let s = go(null, '/', null);
    const today = s.to;
    s = go(s.model, '/accounts', { kind: 'push' });
    s = historyBack(s.model, today.location, { kind: 'swipe' });
    expect(s.motion).toBe('none');
    expect(s.to.id).toBe(today.id);
  });

  it('gives a screen opened from outside the parent its Back goes to', () => {
    let s = go(null, '/goals/g1/edit', null);
    const plan = s.to;
    const m = withParent(s.model, plan.id, '/goals/g1', newId);
    expect(paths(m)).toEqual(['/goals/g1', '/goals/g1/edit']);
    expect(parentOf(m)?.synthetic).toBe(true);
    // Back replaces the entry with the made-up parent, keeping its page.
    const parent = parentOf(m)!;
    s = go(m, '/goals/g1', { kind: 'pop' }, { type: 'REPLACE' });
    expect(s.to.id).toBe(parent.id);
    expect(s.to.synthetic).toBe(false);
    // Only for a lone screen, and never its own path.
    expect(withParent(s.model, s.to.id, '/goals/g1', newId)).toBe(s.model);
    expect(withParent(m, plan.id, '/plan', newId)).toBe(m);
  });

  it('Back from a lone screen replaces it with its fallback', () => {
    let s = go(null, '/review', null);
    s = go(s.model, '/plan', { kind: 'pop' }, { type: 'REPLACE' });
    expect(paths(s.model)).toEqual(['/plan']);
    expect(s.motion).toBe('pop');
  });

  it('an unlabelled history Back to another section switches tab', () => {
    let s = go(null, '/', null);
    const today = s.to;
    s = go(s.model, '/plan', { kind: 'tab', tab: 2 });
    s = historyBack(s.model, today.location, null);
    expect(s.model.tab).toBe(0);
    expect(s.to.id).toBe(today.id);
    expect(s.motion).toBe('none');
  });

  it('starts over when the layout switches between iPhone and Mac, keeping the screen', () => {
    const s = go(null, '/settings', null);
    const mac = arrive(s.model, { location: s.to.location, idx, navigationType: 'POP' }, null, 0, newId, true);
    expect(mac.model.desktop).toBe(true);
    expect(mac.model.tab).toBe(6);
    expect(topOf(mac.model).id).toBe(s.to.id);
  });
});
