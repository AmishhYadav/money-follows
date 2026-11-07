import { useEffect, useState } from 'react';
import { Lock } from '@phosphor-icons/react';
import { useLockStore } from './passcode';

/**
 * Best-effort app-switcher privacy cover.
 * On `visibilitychange` to `hidden`, covers the viewport so OS app-switcher snapshots show the
 * Money Follows mark instead of balances.
 */
export function Cover() {
  const coverEnabled = useLockStore((s) => s.coverEnabled);
  const lockEnabled = useLockStore((s) => s.enabled);
  const [hidden, setHidden] = useState(
    typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false,
  );

  useEffect(() => {
    if (!coverEnabled && !lockEnabled) {
      setHidden(false);
      return;
    }
    const onVisibility = () => {
      setHidden(document.visibilityState === 'hidden');
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [coverEnabled, lockEnabled]);

  if (!hidden || (!coverEnabled && !lockEnabled)) return null;

  return (
    <div
      aria-hidden="true"
      data-testid="app-switcher-cover"
      className="fixed inset-0 z-[9998] grid place-items-center bg-canvas pointer-events-none"
    >
      <div className="grid place-items-center gap-3">
        <span className="grid size-14 place-items-center rounded-2xl bg-tint-fill text-on-tint shadow-sm">
          <Lock size={28} weight="fill" aria-hidden />
        </span>
        <span className="text-subhead font-semibold tracking-tight text-ink-2">Money Follows</span>
      </div>
    </div>
  );
}

export default Cover;
