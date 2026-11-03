import { useCallback } from 'react';
import { useLocation, useNavigate, type NavigateFunction, type NavigateOptions } from 'react-router';
import { parentOf, topOf, type NavKind } from '@/app/navModel';
import { getModel, setIntent } from '@/app/navStore';

export type { NavKind };

export function setNav(kind: NavKind) {
  setIntent({ kind });
}

/** Navigation with native-feeling transitions. */
export function useGo() {
  const navigate = useNavigate();
  const go = useCallback(
    (to: string, kind: NavKind = 'push', opts: NavigateOptions = {}) => {
      setNav(kind);
      navigate(to, opts);
    },
    [navigate],
  );
  return go;
}

const historyIdx = () => (window.history.state as { idx?: number } | null)?.idx ?? 0;

/**
 * Back one screen in the current section's stack, like a navigation controller. When the screen
 * under this one is the previous history entry, that's a history Back; after tab switches it isn't,
 * so the stack's parent replaces this entry instead. With nothing under it (the app opened straight
 * onto this screen), Back goes to `fallback`.
 */
export function goBack(navigate: NavigateFunction, pathname: string, fallback: string, swiped = false) {
  const m = getModel();
  const onStack = m && topOf(m).location.pathname === pathname;
  setIntent({ kind: swiped ? 'swipe' : 'pop' });
  if (!onStack) {
    // A page outside the stack (the public timetable preview): plain history.
    if (historyIdx() > 0) navigate(-1);
    else navigate(fallback, { replace: true });
    return;
  }
  const parent = parentOf(m);
  if (!parent) navigate(fallback, { replace: true });
  else if (!parent.synthetic && historyIdx() > 0 && parent.idx === historyIdx() - 1) navigate(-1);
  else navigate(parent.location.pathname + parent.location.search, { replace: true });
}

/** Back one screen, or to `fallback` when the app opened straight onto this one (a notification tap). */
export function useBack(fallback = '/') {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  return useCallback(() => goBack(navigate, pathname, fallback), [navigate, pathname, fallback]);
}
