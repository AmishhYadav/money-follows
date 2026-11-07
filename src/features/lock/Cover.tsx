import { useEffect, useState } from 'react';
import { BrandMark } from '@/ui/icons';
import { useLockStore } from './passcode';

/**
 * Best-effort app-switcher privacy cover.
 * On `visibilitychange` to `hidden` (and window blur when lock is on), covers the viewport so OS
 * app-switcher snapshots show the Money Follows mark instead of balances.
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
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9998,
        background: 'var(--bg-canvas)',
        display: 'grid',
        placeItems: 'center',
        pointerEvents: 'none',
      }}
    >
      <div style={{ display: 'grid', placeItems: 'center', gap: 12 }}>
        <BrandMark size={56} />
        <span
          style={{
            fontSize: 'var(--text-subhead)',
            fontWeight: 600,
            color: 'var(--text-secondary)',
            letterSpacing: '-0.01em',
          }}
        >
          Money Follows
        </span>
      </div>
    </div>
  );
}

export default Cover;
