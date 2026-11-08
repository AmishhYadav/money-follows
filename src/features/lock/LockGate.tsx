import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Backspace, Fingerprint, Lock, WarningCircle } from '@phosphor-icons/react';
import { signOut } from '@/data/auth';
import { haptic } from '@/lib/haptics';
import { Button } from '@/ui/Button';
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
        haptic('warning');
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
      haptic('tick');
      setError(null);
      setPin((prev) => (prev.length >= 6 ? prev : prev + d));
    },
    [busy, lockedUntil],
  );

  const onBackspace = useCallback(() => {
    if (busy) return;
    haptic('tick');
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
      className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-5 py-6 text-ink"
    >
      <div className="flex w-full max-w-[340px] flex-col items-center gap-5">
        <span className="grid size-12 place-items-center rounded-2xl bg-tint-fill text-on-tint">
          <Lock size={24} weight="fill" aria-hidden />
        </span>
        <div className="text-center">
          <h1 className="text-title2 font-bold">Money Follows is locked</h1>
          <p className="mt-1.5 text-footnote text-ink-2">
            Enter your passcode{webauthnId ? ' or use Face ID / Touch ID' : ''} to continue.
          </p>
        </div>

        {/* Passcode dots */}
        <div
          role="status"
          aria-live="polite"
          aria-label={`${pin.length} digits entered`}
          className="flex min-h-5 items-center gap-3"
        >
          {[0, 1, 2, 3, 4, 5].map((i) => {
            const filled = i < pin.length;
            const visible = i < 4 || i < pin.length;
            if (!visible) return null;
            return (
              <span
                key={i}
                className={`size-3 rounded-full transition-all duration-150 ${
                  filled ? 'scale-110 bg-tint-fill' : 'border border-line-strong bg-surface-2'
                }`}
              />
            );
          })}
        </div>

        {(waitSeconds > 0 || error) && (
          <div
            role="alert"
            className="inline-flex items-center gap-1.5 text-center text-footnote text-bad"
          >
            <WarningCircle size={16} weight="fill" aria-hidden />
            <span>{waitSeconds > 0 ? `Locked for ${waitSeconds}s after repeated tries.` : error}</span>
          </div>
        )}

        {/* Keypad */}
        <div className="grid w-full max-w-[280px] grid-cols-3 gap-3">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
            <button
              key={digit}
              type="button"
              disabled={waitSeconds > 0 || busy}
              onClick={() => onDigit(digit)}
              className="pressable min-h-[56px] rounded-2xl bg-surface text-title2 font-semibold text-ink shadow-[0_0_0_0.5px_var(--color-edge)] hover:bg-press active:bg-press disabled:opacity-40 num"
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
            className="pressable grid min-h-[56px] place-items-center rounded-2xl text-footnote font-semibold text-tint hover:bg-press active:bg-press"
          >
            {webauthnId ? <Fingerprint size={24} weight="bold" aria-hidden /> : 'Clear'}
          </button>
          <button
            type="button"
            disabled={waitSeconds > 0 || busy}
            onClick={() => onDigit('0')}
            className="pressable min-h-[56px] rounded-2xl bg-surface text-title2 font-semibold text-ink shadow-[0_0_0_0.5px_var(--color-edge)] hover:bg-press active:bg-press disabled:opacity-40 num"
          >
            0
          </button>
          <button
            type="button"
            aria-label="Delete digit"
            disabled={busy || pin.length === 0}
            onClick={onBackspace}
            className="pressable grid min-h-[56px] place-items-center rounded-2xl text-ink-2 hover:bg-press active:bg-press disabled:opacity-30"
          >
            <Backspace size={22} weight="bold" aria-hidden />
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
          disabled={busy}
          onClick={() => {
            // Sign out first: dropping the lock before the session is gone would show the app meanwhile.
            setBusy(true);
            void signOut()
              .then(() => clearLockState())
              .finally(() => setBusy(false));
          }}
          className="min-h-11 px-3 py-2 text-footnote text-ink-2 hover:text-ink"
        >
          Forgot passcode? Sign out to reset lock
        </button>
      </div>
      <Cover />
    </main>
  );
}

export default LockGate;
