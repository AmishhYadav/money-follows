import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { signOut } from '@/data/auth';
import { haptic } from '@/lib/haptics';
import { Button } from '@/ui/Button';
import { BrandMark, Icon } from '@/ui/icons';
import { Cover } from './Cover';
import { attemptPasscode, clearLockState, useLockStore } from './passcode';
import { verifyBiometric } from './webauthn';

export function LockGate({ children }: { children?: ReactNode }) {
  const enabled = useLockStore((s) => s.enabled);
  const locked = useLockStore((s) => s.locked);
  const webauthnId = useLockStore((s) => s.webauthnId);
  const lockedUntil = useLockStore((s) => s.lockedUntil);
  const unlockSession = useLockStore((s) => s.unlockSession);
  const markHidden = useLockStore((s) => s.markHidden);
  const markVisible = useLockStore((s) => s.markVisible);

  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const promptedBio = useRef(false);

  // Track background / foreground transitions for relock after 1, 5 or 15 minutes.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        markHidden(Date.now());
      } else {
        markVisible(Date.now());
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [markHidden, markVisible]);

  // Tick countdown while in lockout backoff.
  useEffect(() => {
    if (!locked || lockedUntil <= Date.now()) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      const t = Date.now();
      setNowMs(t);
      if (t >= lockedUntil) window.clearInterval(id);
    }, 500);
    return () => window.clearInterval(id);
  }, [locked, lockedUntil]);

  const tryBiometric = useCallback(async () => {
    if (!webauthnId || busy) return;
    setBusy(true);
    setError(null);
    const ok = await verifyBiometric(webauthnId);
    setBusy(false);
    if (ok) {
      haptic('success');
      setPin('');
      unlockSession();
    }
  }, [webauthnId, busy, unlockSession]);

  // Prompt Face ID / Touch ID automatically when the lock gate engages.
  useEffect(() => {
    if (enabled && locked && webauthnId && !promptedBio.current) {
      promptedBio.current = true;
      void tryBiometric();
    }
    if (!locked) {
      promptedBio.current = false;
      setPin('');
      setError(null);
    }
  }, [enabled, locked, webauthnId, tryBiometric]);

  const submitPin = useCallback(
    async (candidate: string) => {
      if (busy || candidate.length < 4) return;
      setBusy(true);
      const res = await attemptPasscode(candidate);
      setBusy(false);
      if (res.ok) {
        haptic('success');
        setPin('');
        setError(null);
      } else {
        haptic('error');
        setPin('');
        if (res.lockedUntil > Date.now()) {
          const secs = Math.ceil((res.lockedUntil - Date.now()) / 1000);
          setError(`Too many tries. Wait ${secs}s or sign out below.`);
        } else {
          setError('Wrong passcode. Try again.');
        }
      }
    },
    [busy],
  );

  const onDigit = useCallback(
    (d: string) => {
      if (busy || lockedUntil > Date.now()) return;
      haptic('selection');
      setError(null);
      setPin((prev) => {
        if (prev.length >= 6) return prev;
        const next = prev + d;
        return next;
      });
    },
    [busy, lockedUntil],
  );

  const onBackspace = useCallback(() => {
    if (busy) return;
    haptic('light');
    setError(null);
    setPin((prev) => prev.slice(0, -1));
  }, [busy]);

  // Physical keyboard support on desktop / iPad.
  useEffect(() => {
    if (!enabled || !locked) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        onDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        onBackspace();
      } else if (e.key === 'Enter' && pin.length >= 4) {
        e.preventDefault();
        void submitPin(pin);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled, locked, onDigit, onBackspace, pin, submitPin]);

  const waitSeconds = lockedUntil > nowMs ? Math.ceil((lockedUntil - nowMs) / 1000) : 0;

  if (!enabled || !locked) {
    return (
      <>
        {children}
        <Cover />
      </>
    );
  }

  return (
    <main
      aria-label="Unlock Money Follows"
      style={{
        minHeight: '100dvh',
        background: 'var(--bg-canvas)',
        color: 'var(--text-primary)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px 20px calc(24px + var(--safe-bottom, 0px))',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: 340,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 20,
        }}
      >
        <BrandMark size={48} />
        <div style={{ textAlign: 'center' }}>
          <h1 style={{ fontSize: 'var(--text-title2)', fontWeight: 700, margin: 0 }}>Money Follows is locked</h1>
          <p style={{ fontSize: 'var(--text-footnote)', color: 'var(--text-secondary)', margin: '6px 0 0' }}>
            Enter your passcode{webauthnId ? ' or use Face ID / Touch ID' : ''} to continue.
          </p>
        </div>

        {/* Passcode dots */}
        <div
          role="status"
          aria-live="polite"
          aria-label={`${pin.length} digits entered`}
          style={{ display: 'flex', gap: 12, minHeight: 20, alignItems: 'center' }}
        >
          {[0, 1, 2, 3, 4, 5].map((i) => {
            const filled = i < pin.length;
            const visible = i < 4 || i < pin.length;
            if (!visible) return null;
            return (
              <span
                key={i}
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: 999,
                  background: filled ? 'var(--brand)' : 'var(--fill-secondary)',
                  border: filled ? 'none' : '1.5px solid var(--sep-opaque)',
                  transition: 'transform 120ms ease, background 120ms ease',
                  transform: filled ? 'scale(1.08)' : 'scale(1)',
                }}
              />
            );
          })}
        </div>

        {(waitSeconds > 0 || error) && (
          <div
            role="alert"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 'var(--text-footnote)',
              color: 'var(--Status-Over-text, var(--red))',
              textAlign: 'center',
            }}
          >
            <Icon name="warning" size={16} />
            <span>{waitSeconds > 0 ? `Locked for ${waitSeconds}s after repeated tries.` : error}</span>
          </div>
        )}

        {/* Keypad */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: 12,
            width: '100%',
            maxWidth: 280,
          }}
        >
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
            <button
              key={digit}
              type="button"
              disabled={waitSeconds > 0 || busy}
              onClick={() => onDigit(digit)}
              style={{
                minHeight: 56,
                borderRadius: 'var(--r-lg, 16px)',
                background: 'var(--bg-grouped-row)',
                border: '1px solid var(--sep)',
                fontSize: 'var(--text-title2)',
                fontWeight: 600,
                fontVariantNumeric: 'tabular-nums',
                color: 'var(--text-primary)',
                cursor: 'pointer',
              }}
            >
              {digit}
            </button>
          ))}
          <button
            type="button"
            aria-label={webauthnId ? 'Unlock with Face ID or Touch ID' : 'Clear passcode'}
            disabled={busy}
            onClick={() => {
              if (webauthnId) void tryBiometric();
              else setPin('');
            }}
            style={{
              minHeight: 56,
              borderRadius: 'var(--r-lg, 16px)',
              background: 'transparent',
              border: '1px solid transparent',
              fontSize: 'var(--text-footnote)',
              fontWeight: 600,
              color: 'var(--brand)',
              display: 'grid',
              placeItems: 'center',
              cursor: 'pointer',
            }}
          >
            {webauthnId ? <Icon name="lock" size={22} /> : 'Clear'}
          </button>
          <button
            type="button"
            disabled={waitSeconds > 0 || busy}
            onClick={() => onDigit('0')}
            style={{
              minHeight: 56,
              borderRadius: 'var(--r-lg, 16px)',
              background: 'var(--bg-grouped-row)',
              border: '1px solid var(--sep)',
              fontSize: 'var(--text-title2)',
              fontWeight: 600,
              fontVariantNumeric: 'tabular-nums',
              color: 'var(--text-primary)',
              cursor: 'pointer',
            }}
          >
            0
          </button>
          <button
            type="button"
            aria-label="Delete digit"
            disabled={busy || pin.length === 0}
            onClick={onBackspace}
            style={{
              minHeight: 56,
              borderRadius: 'var(--r-lg, 16px)',
              background: 'transparent',
              border: '1px solid transparent',
              color: 'var(--text-secondary)',
              display: 'grid',
              placeItems: 'center',
              cursor: 'pointer',
            }}
          >
            ⌫
          </button>
        </div>

        <Button
          variant="primary"
          size="lg"
          block
          disabled={pin.length < 4 || waitSeconds > 0 || busy}
          onClick={() => void submitPin(pin)}
        >
          Unlock
        </Button>

        <button
          type="button"
          onClick={() => {
            clearLockState();
            void signOut();
          }}
          style={{
            background: 'none',
            border: 'none',
            padding: '10px 12px',
            minHeight: 44,
            fontSize: 'var(--text-footnote)',
            color: 'var(--text-secondary)',
            cursor: 'pointer',
          }}
        >
          Forgot passcode? Sign out to reset lock
        </button>
      </div>
      <Cover />
    </main>
  );
}

export default LockGate;
