// Screens like a UITabBarController of navigation controllers (the model is in navModel.ts):
//
// - Each section (iPhone tab, Mac sidebar item) keeps its own stack of screens, mounted, with its
//   state and scroll position. Switching tabs shows that stack as it was left; the screens of other
//   tabs wait inside <Activity mode="hidden"> (no effects, updates deferred), so a switch is instant.
// - A pushed screen slides in from the right over the one you came from, which drifts left under a
//   dim; Back reverses it. The screen you came from stays mounted underneath, pinned at its scroll
//   offset, so Back (and the edge swipe, useEdgeSwipe.ts) reveals it exactly as it was.
// - The screen on top owns the window scroll and the normal flow; every other one is pinned in a
//   fixed container scrolled to where it was. Only transform and opacity animate, through the Web
//   Animations API, so the compositor keeps slides smooth while React renders.
//
// Screens that aren't on top can't navigate: their router contexts are guarded, so an effect in a
// screen waiting underneath can never move the app somewhere else.

import { Activity, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  NavigationType,
  UNSAFE_DataRouterContext as DataRouterContext,
  UNSAFE_LocationContext as LocationContext,
  UNSAFE_NavigationContext as NavigationContext,
  useLocation,
  useNavigate,
  useNavigationType,
  useOutlet,
  useRoutes,
  type Location,
} from 'react-router';
import { useIsDesktop } from '@/data/hooks';
import { goBack } from '@/lib/nav';
import { isIOS, isStandalone } from '@/lib/platform';
import { arrive, withParent, type Entry, type Model, type Motion } from './navModel';
import { clearIntent, forgetPage, publishModel, readIntent } from './navStore';
import { PageContext, type BackInfo, type PageCtx } from './page';
import { syncRoutes } from './routes';
import { useEdgeSwipe } from './useEdgeSwipe';

type Role = 'current' | 'under' | 'leaving' | 'hidden';

interface Nav {
  /** The arrival this state answers (location key + layout). */
  key: string;
  model: Model;
  motion: Motion;
  from: Entry | null;
  to: Entry;
}

let seq = 0;
const newId = () => `p${++seq}`;
const order = (id: string) => Number(id.slice(1));

const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const historyIdx = () => (window.history.state as { idx?: number } | null)?.idx ?? 0;

const PHONE = { duration: 460, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' };
const MAC = { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' };
const at = (x: string) => `translate3d(${x}, 0, 0)`;
/** How many screens below the one underneath stay mounted in a stack. */
const KEEP_DEEP = 4;

/** iPhone Safari before install has its own edge swipe for history; ours is for the installed app. */
const swipeAllowed = () => !(isIOS && !isStandalone());

export function RouteStack() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const outlet = useOutlet();
  const desktop = useIsDesktop();
  const navigate = useNavigate();

  const [nav, setNav] = useState<Nav | null>(null);
  /** The arrival whose slide has finished. */
  const [settled, setSettled] = useState('');
  /** The screen underneath that is mounted live (visible on demand), ready for Back and the swipe. */
  const [liveId, setLiveId] = useState<string | null>(null);
  const elements = useRef(new Map<string, ReactNode>());
  const nodes = useRef(new Map<string, HTMLDivElement>());
  const backInfo = useRef(new Map<string, BackInfo>());
  const dimRef = useRef<HTMLDivElement>(null);
  const swipeRef = useRef<ReturnType<typeof useEdgeSwipe> | null>(null);

  const arrivalKey = `${location.key}:${desktop ? 'mac' : 'phone'}`;
  let state = nav;
  if (!state || state.key !== arrivalKey) {
    // A navigation. Settled during render, so the screens reach the page in the same commit.
    const intent = readIntent();
    const step = arrive(state?.model ?? null, { location, idx: historyIdx(), navigationType }, intent, window.scrollY, newId, desktop);
    let motion = step.motion;
    // A Back the system already animated (Safari's own swipe), or Reduce Motion: no slide of ours.
    if (motion === 'pop' && !intent && swipeRef.current?.systemSwipeRecent()) motion = 'none';
    if (reduceMotion()) motion = 'none';
    state = { key: arrivalKey, model: step.model, motion, from: step.from, to: step.to };
    setNav(state);
    // The screen we just left is now the one underneath: it stays mounted live (no hide-and-show churn).
    const s = step.model.stacks[step.model.tab];
    if (step.from && s.length > 1 && s[s.length - 2].id === step.from.id) setLiveId(step.from.id);
  }
  const { model, motion, from, to } = state;
  const sliding = motion !== 'none' && settled !== state.key && !!from && from.id !== to.id;

  const stack = model.stacks[model.tab];
  const top = stack[stack.length - 1];
  const parent = stack.length > 1 ? stack[stack.length - 2] : null;
  // The current screen's element is the router's outlet; others keep the one they last had.
  elements.current.set(top.id, outlet);

  // Who is mounted, and as what.
  const pages = useMemo(() => {
    const list: { entry: Entry; role: Role }[] = [];
    const has = (id: string) => elements.current.has(id);
    stack.forEach((e, i) => {
      const depth = stack.length - 1 - i;
      if (depth === 0) list.push({ entry: e, role: 'current' });
      else if (depth === 1) {
        const live = e.id === liveId || (sliding && motion === 'push' && e.id === from?.id);
        if (live) list.push({ entry: e, role: 'under' });
        else if (has(e.id)) list.push({ entry: e, role: 'hidden' });
      } else if (depth <= KEEP_DEEP && has(e.id)) list.push({ entry: e, role: 'hidden' });
    });
    model.stacks.forEach((s, t) => {
      if (t === model.tab || !s.length) return;
      const e = s[s.length - 1];
      if (has(e.id)) list.push({ entry: e, role: 'hidden' });
    });
    if (sliding && motion === 'pop' && from && !list.some((p) => p.entry.id === from.id)) list.push({ entry: from, role: 'leaving' });
    // A stable DOM order (oldest first), so React never moves a mounted screen; z-index stacks them.
    return list.sort((a, b) => order(a.entry.id) - order(b.entry.id));
  }, [model, stack, liveId, sliding, motion, from]);

  // Forget what belongs to screens that are gone.
  useLayoutEffect(() => {
    const keep = new Set(pages.map((p) => p.entry.id));
    for (const s of model.stacks) for (const e of s) keep.add(e.id);
    for (const id of [...elements.current.keys()]) {
      if (keep.has(id)) continue;
      elements.current.delete(id);
      backInfo.current.delete(id);
      forgetPage(id);
    }
  }, [pages, model]);

  useLayoutEffect(() => {
    publishModel(model);
  }, [model]);

  // A label is for one navigation only: a later Back gesture or a notification tap must not reuse it.
  useLayoutEffect(() => {
    clearIntent();
    swipeRef.current?.landed();
  }, [state.key]);

  useLayoutEffect(() => {
    window.history.scrollRestoration = 'manual';
  }, []);

  // Scroll: the screen on top gets its own offset back; screens pinned underneath show theirs.
  useLayoutEffect(() => {
    for (const p of pages) {
      if (p.role !== 'under' && p.role !== 'leaving') continue;
      const el = nodes.current.get(p.entry.id);
      if (el && el.dataset.sy !== String(p.entry.scrollY)) {
        el.scrollTop = p.entry.scrollY;
        el.dataset.sy = String(p.entry.scrollY);
      }
    }
  }, [pages]);
  useLayoutEffect(() => {
    if (from && from.id === to.id) return;
    const y = to.scrollY;
    window.scrollTo(0, y);
    for (const p of pages) if (p.role === 'current' || p.role === 'hidden') delete nodes.current.get(p.entry.id)?.dataset.sy;
    if (y <= 0) return;
    // A screen that grows over its first frames (charts, lazy lists) gets the rest of its offset then.
    let tries = 0;
    let raf = 0;
    const retry = () => {
      if (Math.abs(window.scrollY - y) < 2 || ++tries > 8) return;
      window.scrollTo(0, y);
      raf = requestAnimationFrame(retry);
    };
    raf = requestAnimationFrame(retry);
    const stop = () => cancelAnimationFrame(raf);
    window.addEventListener('touchstart', stop, { once: true, passive: true });
    window.addEventListener('wheel', stop, { once: true, passive: true });
    return () => {
      stop();
      window.removeEventListener('touchstart', stop);
      window.removeEventListener('wheel', stop);
    };
    // Once per arrival.
  }, [state.key]);

  // The slide.
  useLayoutEffect(() => {
    if (!sliding || !from) return;
    const page = nodes.current.get(to.id);
    const old = nodes.current.get(from.id);
    const key = state.key;
    const finish = () => setSettled(key);
    if (!page || !old) {
      finish();
      return;
    }
    const push = motion === 'push';
    let anims: Animation[];
    if (desktop) {
      // The Mac doesn't slide whole screens; a short settle reads as the same move.
      anims = [
        page.animate({ opacity: [0, 1], transform: [at(push ? '14px' : '-14px'), at('0')] }, { ...MAC, fill: 'backwards' }),
        old.animate({ opacity: [1, 0] }, { duration: 140, easing: 'ease-out', fill: 'forwards' }),
      ];
    } else {
      const dim = dimRef.current;
      anims = [
        page.animate({ transform: push ? [at('100%'), at('0')] : [at('-30%'), at('0')] }, { ...PHONE, fill: 'backwards' }),
        old.animate({ transform: push ? [at('0'), at('-30%')] : [at('0'), at('100%')] }, { ...PHONE, fill: 'forwards' }),
        ...(dim ? [dim.animate({ opacity: push ? [0, 1] : [1, 0] }, { ...PHONE, fill: 'forwards' })] : []),
      ];
    }
    let current = true;
    const done = () => {
      if (!current) return;
      current = false;
      finish();
    };
    Promise.all(anims.map((a) => a.finished))
      .then(done)
      .catch(() => {});
    // Never strand a screen mid-slide if an animation stalls (a suspended app, a browser quirk).
    const fallback = window.setTimeout(done, (desktop ? MAC.duration : PHONE.duration) + 400);
    return () => {
      current = false;
      window.clearTimeout(fallback);
      for (const a of anims) a.cancel();
    };
  }, [sliding, state.key, from, to, motion, desktop]);

  // Once a screen has settled, mount the one under it live (it may have been waiting hidden), so
  // Back and the edge swipe reveal it at once. Done when the main thread is idle, never mid-slide.
  useLayoutEffect(() => {
    if (sliding || !parent || parent.id === liveId) return;
    const run = () => setLiveId(parent.id);
    if (typeof window.requestIdleCallback === 'function') {
      const h = window.requestIdleCallback(run, { timeout: 600 });
      return () => window.cancelIdleCallback(h);
    }
    const h = window.setTimeout(run, 120);
    return () => window.clearTimeout(h);
  }, [sliding, parent, liveId]);

  // A screen opened from outside reports where its Back goes: give it that parent underneath.
  const report = useCallback((id: string, info: BackInfo) => {
    backInfo.current.set(id, info);
    if (!info.back) return;
    setNav((n) => {
      if (!n) return n;
      const m = withParent(n.model, id, info.backTo, newId);
      return m === n.model ? n : { ...n, model: m };
    });
  }, []);

  const pageInfo = backInfo.current.get(top.id);
  const swipe = useEdgeSwipe({
    enabled: !desktop && swipeAllowed(),
    targets: () => {
      if (sliding || !parent || parent.id !== liveId || !backInfo.current.get(top.id)?.back) return null;
      if (document.querySelector('dialog[open]')) return null;
      const page = nodes.current.get(top.id);
      const under = nodes.current.get(parent.id);
      return page && under ? { page, under, dim: dimRef.current } : null;
    },
    onCommit: () => goBack(navigate, location.pathname, pageInfo?.backTo ?? '/', true),
  });
  swipeRef.current = swipe;

  return (
    <div className="route-stack">
      {pages.map(({ entry, role }) => (
        <Page
          key={entry.id}
          entry={entry}
          role={role}
          entering={role === 'current' && sliding ? motion : undefined}
          leaving={(role === 'under' || role === 'leaving') && sliding && entry.id === from?.id ? motion : undefined}
          navigationType={role === 'current' ? navigationType : NavigationType.Pop}
          element={role === 'current' ? outlet : elements.current.get(entry.id)}
          report={report}
          nodes={nodes.current}
        />
      ))}
      {!desktop ? <div ref={dimRef} className="route-dim" data-show={sliding ? '' : undefined} aria-hidden /> : null}
    </div>
  );
}

interface PageProps {
  entry: Entry;
  role: Role;
  /** This screen is sliding in (push) or back in (pop). */
  entering?: Motion;
  /** This screen is sliding away under a push, or off to the right on Back. */
  leaving?: Motion;
  navigationType: NavigationType;
  element: ReactNode | undefined;
  report: (id: string, info: BackInfo) => void;
  nodes: Map<string, HTMLDivElement>;
}

function Page({ entry, role, entering, leaving, navigationType, element, report, nodes }: PageProps) {
  const { id } = entry;
  const active = role === 'current';
  const ctx = useMemo<PageCtx>(() => ({ id, active, report: (info) => report(id, info) }), [id, active, report]);
  const routers = useGuardedRouters(active);
  const content = element === undefined ? <RoutedPage location={entry.location} /> : element;
  return (
    <div
      ref={(el) => {
        if (!el) return;
        nodes.set(id, el);
        return () => {
          if (nodes.get(id) === el) nodes.delete(id);
        };
      }}
      className="route-page"
      data-role={role}
      data-entering={entering}
      data-leaving={leaving}
      inert={!active}
      aria-hidden={active ? undefined : true}
    >
      <Activity mode={role === 'hidden' ? 'hidden' : 'visible'}>
        <DataRouterContext.Provider value={routers.data}>
          <NavigationContext.Provider value={routers.navigation}>
            <PageContext.Provider value={ctx}>
              <LocationContext.Provider value={{ location: entry.location, navigationType }}>{content}</LocationContext.Provider>
            </PageContext.Provider>
          </NavigationContext.Provider>
        </DataRouterContext.Provider>
      </Activity>
    </div>
  );
}

/** A screen the router isn't showing (a parent made up for a deep link), rendered from the route table. */
function RoutedPage({ location }: { location: Location }) {
  const routes = useMemo(() => syncRoutes(), []);
  return useRoutes(routes, location);
}

/**
 * The router as this screen sees it: navigation goes through only while the screen is on top. The
 * objects are stable per screen (a ref holds the flag), so nothing re-renders when a screen moves
 * between on top and underneath.
 */
function useGuardedRouters(active: boolean) {
  const data = useContext(DataRouterContext);
  const navigation = useContext(NavigationContext);
  const on = useRef(active);
  // Set during render: a screen that just came on top may navigate from its first effects.
  on.current = active;
  return useMemo(() => {
    const guardNavigator = <N extends { push: (...a: never[]) => void; replace: (...a: never[]) => void; go: (n: number) => void }>(n: N): N => {
      const g = Object.create(n) as N;
      g.push = (...a) => (on.current ? n.push(...a) : undefined);
      g.replace = (...a) => (on.current ? n.replace(...a) : undefined);
      g.go = (d) => (on.current ? n.go(d) : undefined);
      return g;
    };
    let guardedData = data;
    if (data) {
      const router = Object.create(data.router) as typeof data.router;
      router.navigate = ((...a: Parameters<typeof data.router.navigate>) => (on.current ? data.router.navigate(...a) : Promise.resolve())) as typeof data.router.navigate;
      guardedData = { ...data, router, navigator: guardNavigator(data.navigator) };
    }
    return { data: guardedData, navigation: { ...navigation, navigator: guardNavigator(navigation.navigator) } };
  }, [data, navigation]);
}
