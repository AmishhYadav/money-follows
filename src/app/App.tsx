import { lazy, Suspense, useEffect, useMemo } from 'react';
import { createBrowserRouter, RouterProvider, useNavigate } from 'react-router';
import { useAuth } from '@/data/auth';
import { useDB } from '@/data/store';
import { onSyncError, pull } from '@/data/sync';
import { DerivedProvider, useIsDesktop, useLedger } from '@/data/hooks';
import { refreshPush, setBadge } from '@/lib/push';
import { Sidebar, TabBar, useShortcuts } from './Navigation';
import { RouteStack } from './RouteStack';
import { ToastHost, toast } from '@/ui/Toast';
import { Button } from '@/ui/Button';
import { BrandMark } from './Brand';
import { QuickAddHost } from '@/features/quickadd/QuickAddHost';
import { LockGate } from '@/features/lock/LockGate';
import { appRoutes, loaders } from './routes';

// First-run screens: a signed-in owner never downloads them. The gate shows the Splash meanwhile.
const Welcome = lazy(() => import('@/features/onboarding/Welcome').then((m) => ({ default: m.Welcome })));
const Setup = lazy(() => import('@/features/onboarding/Setup').then((m) => ({ default: m.Setup })));

/**
 * Load every lazy screen once the app has settled, one chunk at a time while the main thread is
 * idle, so no first tap waits for code (the router holds a navigation until its chunk is in).
 */
function preloadScreens() {
  const queue = Object.values(loaders);
  // Safari has no requestIdleCallback; a short timeout keeps each chunk in its own task there.
  const idle = (fn: () => void) => (typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback(fn, { timeout: 1500 }) : window.setTimeout(fn, 60));
  let cancelled = false;
  const next = () => {
    const load = queue.shift();
    if (cancelled || !load) return;
    load()
      .catch(() => {})
      .finally(() => idle(next));
  };
  const start = window.setTimeout(() => idle(next), 1200);
  return () => {
    cancelled = true;
    window.clearTimeout(start);
  };
}

function Splash() {
  return (
    <div className="grid min-h-dvh place-items-center" role="status" aria-busy="true" aria-label="Loading Money Follows">
      <BrandMark size={64} className="[animation:mf-pulse_1.8s_var(--ease-in-out)_infinite] rounded-[16px]" />
    </div>
  );
}

function CantLoad() {
  return (
    <div className="grid min-h-dvh place-items-center px-8 text-center">
      <div>
        <BrandMark size={56} className="mx-auto mb-5" />
        <h1 className="type-display text-title1">Can't reach Money Follows</h1>
        <p className="mx-auto mt-2 max-w-[28ch] text-subhead text-ink-2">
          Your data hasn't been downloaded to this device yet. Connect to the internet and try again.
        </p>
        <Button className="mt-6" onClick={() => pull().catch(() => toast('Still offline.', { tone: 'info' }))}>
          Try again
        </Button>
      </div>
    </div>
  );
}

/** Keeps the Home Screen badge and push subscription fresh, and follows notification taps. */
function Background() {
  const navigate = useNavigate();
  const { txns } = useLedger();
  const inbox = useMemo(() => txns.reduce((n, t) => n + (t.needs_review ? 1 : 0), 0), [txns]);
  useEffect(() => {
    setBadge(inbox);
  }, [inbox]);
  useEffect(() => {
    refreshPush();
    onSyncError((m) => toast(m, { tone: 'error' }));
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'navigate' && typeof e.data.url === 'string') {
        const url = new URL(e.data.url);
        navigate(url.pathname + url.search);
      }
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [navigate]);
  return null;
}

function Shell() {
  const desktop = useIsDesktop();
  useShortcuts(desktop);
  useEffect(preloadScreens, []);
  return (
    <>
      <a
        href="#main-content"
        className="sr-only fixed left-4 top-[calc(var(--sat)+8px)] z-[100] rounded-full bg-ink px-4 py-3 text-body font-semibold text-surface focus:not-sr-only focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tint"
      >
        Skip to main content
      </a>
      {desktop ? <Sidebar /> : null}
      <div className={desktop ? 'pl-[260px]' : ''}>
        <RouteStack />
      </div>
      {!desktop ? <TabBar /> : null}
      <QuickAddHost />
      <Background />
    </>
  );
}

function Root() {
  const status = useAuth((s) => s.status);
  const hydrated = useDB((s) => s.hydrated);
  const profile = useDB((s) => s.profile);

  let body;
  let shell = false;
  if (status === 'loading') body = <Splash />;
  else if (status === 'signedOut') body = <Welcome />;
  else if (!hydrated) body = <Splash />;
  else if (!profile) body = <CantLoad />;
  else if (!profile.onboarded_at) body = <Setup />;
  else {
    body = <Shell />;
    shell = true;
  }

  const gatedBody = shell ? (
    <LockGate>
      {body}
      <ToastHost shell />
    </LockGate>
  ) : body;

  return (
    <DerivedProvider>
      <Suspense fallback={<Splash />}>{gatedBody}</Suspense>
      {!shell ? <ToastHost shell={false} /> : null}
    </DerivedProvider>
  );
}

const router = createBrowserRouter([
  {
    path: '/s/:token',
    HydrateFallback: Splash,
    lazy: async () => {
      const { SharedBalance } = await import('@/features/share/SharedBalance');
      return {
        Component: function PublicShare() {
          return (
            <>
              <SharedBalance />
              <ToastHost shell={false} />
            </>
          );
        },
      };
    },
  },
  {
    path: '/',
    element: <Root />,
    HydrateFallback: Splash,
    children: [...appRoutes],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
