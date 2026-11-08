// iOS-style sheet on a native <dialog> (focus trap, Escape, inert background).
// Phone: rises from the bottom, drag the top to dismiss. Desktop: centred card.
//
// Every animation is transform + opacity on the Web Animations API, so the compositor runs it
// even while React is busy rendering what the tap that opened the sheet put inside it. Dragging
// writes the transform straight to the element (no React state per move).

import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useIsDesktop } from '@/data/hooks';
import { prefersReducedMotion } from '@/lib/platform';
import { popLayer, pushLayer } from './layers';
import { cssEase } from './Motion';

// Where focus goes back to when a sheet closes. A sheet opened from another sheet (an action
// sheet's choice opens a form) inherits the first one's opener, since that one is gone by then.
const openers = new WeakMap<HTMLDialogElement, HTMLElement | null>();
function findOpener(): HTMLElement | null {
  const active = document.activeElement as HTMLElement | null;
  const parent = active?.closest('dialog');
  if (parent && openers.has(parent)) return openers.get(parent) ?? null;
  return active && active !== document.body ? active : null;
}

let locks = 0;
function lockScroll() {
  if (locks++ === 0) document.documentElement.style.overflow = 'hidden';
}
function unlockScroll() {
  if (--locks <= 0) {
    locks = 0;
    document.documentElement.style.overflow = '';
  }
}

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  /** Accessible name when the sheet hides its visual header. */
  ariaLabel?: string;
  /** Left header action, usually Cancel. */
  leading?: ReactNode;
  /** Right header action, usually Done/Add. */
  trailing?: ReactNode;
  size?: 'auto' | 'large';
  /** Hide the header row entirely (content brings its own). */
  bare?: boolean;
  children: ReactNode;
}

// ─── motion constants ───────────────────────────────────────────────────────

/** Fully below the screen, plus the 16px the floating sheet sits above the bottom edge. */
const OFFSCREEN = 'translateY(calc(100% + 16px))';
const OPEN_MS = 480;
const CLOSE_MS = 260;
const SPRING_BACK_MS = 430;
const DESKTOP_IN_MS = 300;
const DESKTOP_OUT_MS = 160;
const FADE_MS = 180;
/** Past this offset, or this speed (px per ms), letting go dismisses the sheet. */
const DISMISS_PX = 120;
const DISMISS_SPEED = 0.65;
/** Dragging up pulls back at this fraction, like iOS rubber-banding. */
const RUBBER_BAND = 0.04;

interface Pose {
  transform: string;
  opacity: string;
  scrim: string;
}
const poseOf = (panel: HTMLElement, scrim: HTMLElement): Pose => ({
  transform: getComputedStyle(panel).transform,
  opacity: getComputedStyle(panel).opacity,
  scrim: getComputedStyle(scrim).opacity,
});
const offsetY = (transform: string) => (transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42);
const stopAll = (...els: HTMLElement[]) => els.forEach((el) => el.getAnimations().forEach((a) => a.cancel()));

interface Drag {
  id: number;
  x: number;
  y: number;
  started: boolean;
  /** Where the panel was when the finger took it (it may still have been rising). */
  base: number;
  offset: number;
  height: number;
  trail: Array<{ t: number; y: number }>;
  /** Removes the window listeners. */
  stop: () => void;
}

/** Pixels per ms over the last ~120ms of movement; 0 if the finger rested before letting go. */
function speedOf(trail: Drag['trail'], now: number) {
  const recent = trail.filter((p) => now - p.t < 120);
  if (recent.length < 2) return 0;
  const a = recent[0];
  const b = recent[recent.length - 1];
  return b.t > a.t ? (b.y - a.y) / (b.t - a.t) : 0;
}

export function Sheet({ open, onClose, title, ariaLabel, leading, trailing, size = 'auto', bare, children }: SheetProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(open);
  const desktop = useIsDesktop();
  const titleId = useId();

  const desktopRef = useRef(desktop);
  desktopRef.current = desktop;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // idle: dialog closed · open: shown (rising, resting, being dragged) · closing: exit animation running.
  const phase = useRef<'idle' | 'open' | 'closing'>('idle');
  // Bumped on every change of phase, so a finish handler from an animation that was replaced does nothing.
  const run = useRef(0);
  const locked = useRef(false);
  const exitTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const vetoTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const drag = useRef<Drag | null>(null);
  const flick = useRef(0);

  // A sheet that is closing keeps showing what it showed: the parent has usually cleared its state
  // by then, and an empty sheet sliding away would look broken.
  const live = { title, ariaLabel, leading, trailing, size, bare, children };
  const held = useRef(live);
  if (open) held.current = live;
  const view = held.current;

  // The header floats over the content: clear at rest, real glass once content scrolls under it.
  const head = useRef<HTMLDivElement>(null);
  const [headH, setHeadH] = useState(0);
  const [scrolled, setScrolled] = useState(false);
  useLayoutEffect(() => {
    const el = head.current;
    if (!el) return;
    setHeadH(el.offsetHeight);
    const ro = new ResizeObserver(() => setHeadH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [mounted]);

  const acquire = () => {
    if (!locked.current) {
      locked.current = true;
      lockScroll();
    }
  };
  const release = () => {
    if (locked.current) {
      locked.current = false;
      unlockScroll();
    }
  };

  // ── animations ──

  const rise = (from?: Pose) => {
    const p = panel.current;
    const s = scrim.current;
    if (!p || !s) return;
    stopAll(p, s);
    p.style.transform = '';
    s.style.opacity = '';
    if (prefersReducedMotion()) {
      const easing = cssEase('--ease-out');
      p.animate([{ opacity: from?.opacity ?? 0 }, { opacity: 1 }], { duration: FADE_MS, easing });
      s.animate([{ opacity: from?.scrim ?? 0 }, { opacity: 1 }], { duration: FADE_MS, easing });
    } else if (desktopRef.current) {
      const easing = cssEase('--ease-out-expo');
      p.animate(
        [{ opacity: from?.opacity ?? 0, transform: from?.transform ?? 'scale(0.96)' }, { opacity: 1, transform: 'scale(1)' }],
        { duration: DESKTOP_IN_MS, easing },
      );
      s.animate([{ opacity: from?.scrim ?? 0 }, { opacity: 1 }], { duration: DESKTOP_IN_MS, easing });
    } else {
      const y = from ? offsetY(from.transform) : null;
      // Reopened part-way down: only the distance that is left.
      const left = y === null ? 1 : Math.min(1, Math.max(0.35, y / (p.offsetHeight + 16)));
      p.animate([{ transform: y === null ? OFFSCREEN : `translateY(${y}px)` }, { transform: 'translateY(0px)' }], {
        duration: OPEN_MS * left,
        easing: cssEase('--ease-ios'),
      });
      s.animate([{ opacity: from?.scrim ?? 0 }, { opacity: 1 }], { duration: 300, easing: cssEase('--ease-out') });
    }
  };

  const finish = () => {
    clearTimeout(exitTimer.current);
    run.current++;
    phase.current = 'idle';
    const d = dialog.current;
    d?.close();
    release();
    setMounted(false);
    // close() restores focus itself, unless the opener was swapped out meanwhile.
    const opener = d ? openers.get(d) : null;
    if (opener?.isConnected && !document.querySelector('dialog[open]') && (!document.activeElement || document.activeElement === document.body)) {
      opener.focus({ preventScroll: true });
    }
  };

  /** Slide (or fade) out from wherever the panel is now; `speed` is the finger's speed when a drag let go. */
  const leave = (speed: number) => {
    const p = panel.current;
    const s = scrim.current;
    if (!p || !s) {
      finish();
      return;
    }
    const from = poseOf(p, s);
    stopAll(p, s);
    p.style.transform = '';
    p.style.willChange = '';
    s.style.opacity = '';

    let frames: Keyframe[];
    let ms: number;
    let easing: string;
    if (prefersReducedMotion()) {
      frames = [{ transform: from.transform, opacity: from.opacity }, { transform: from.transform, opacity: 0 }];
      ms = FADE_MS;
      easing = cssEase('--ease-out');
    } else if (desktopRef.current) {
      frames = [{ transform: from.transform, opacity: from.opacity }, { transform: 'scale(0.97)', opacity: 0 }];
      ms = DESKTOP_OUT_MS;
      easing = cssEase('--ease-out');
    } else {
      const y = offsetY(from.transform);
      const far = p.offsetHeight + 16;
      frames = [{ transform: from.transform }, { transform: OFFSCREEN }];
      if (speed > 0) {
        // Let go with a flick: carry on at about the finger's speed, no wind-up.
        ms = Math.min(300, Math.max(200, (far - y) / Math.max(speed * 1.4, 1)));
        easing = 'cubic-bezier(0.3, 0.3, 0.7, 0.85)';
      } else {
        ms = CLOSE_MS * Math.max(0.55, Math.min(1, (far - y) / far));
        easing = cssEase('--ease-ios-in');
      }
    }
    const panelAnim = p.animate(frames, { duration: ms, easing, fill: 'forwards' });
    s.animate([{ opacity: from.scrim }, { opacity: 0 }], { duration: ms, easing, fill: 'forwards' });

    const my = ++run.current;
    const done = () => {
      if (run.current === my) finish();
    };
    panelAnim.onfinish = done;
    clearTimeout(exitTimer.current);
    exitTimer.current = setTimeout(done, ms + 250);
  };

  /** Let go without dismissing: spring back to rest from the dragged offset. */
  const springBack = () => {
    const p = panel.current;
    const s = scrim.current;
    if (!p || !s) return;
    const fromTransform = p.style.transform || 'none';
    const fromScrim = s.style.opacity || '1';
    p.style.transform = '';
    p.style.willChange = '';
    s.style.opacity = '';
    if (prefersReducedMotion()) return;
    const easing = cssEase('--ease-spring-snappy');
    p.animate([{ transform: fromTransform }, { transform: 'translateY(0px)' }], { duration: SPRING_BACK_MS, easing });
    s.animate([{ opacity: fromScrim }, { opacity: 1 }], { duration: SPRING_BACK_MS, easing });
  };

  // ── lifecycle ──

  useEffect(() => {
    if (open) setMounted(true);
  }, [open]);

  // Show. (A layout effect, so the first frame of the rise is already queued when the sheet appears.)
  useLayoutEffect(() => {
    const d = dialog.current;
    if (!d || !open) return;
    if (phase.current === 'closing') {
      // Reopened while leaving: turn around from where it is now. The scroll lock was never released.
      const p = panel.current;
      const s = scrim.current;
      const from = p && s ? poseOf(p, s) : undefined;
      clearTimeout(exitTimer.current);
      run.current++;
      phase.current = 'open';
      rise(from);
      return;
    }
    if (d.open) {
      acquire(); // already shown (StrictMode runs this twice)
      return;
    }
    openers.set(d, findOpener());
    d.showModal();
    acquire();
    phase.current = 'open';
    panel.current?.focus({ preventScroll: true });
    rise();
  }, [open, mounted]);

  // Hide. The exit starts in the same commit that sets open to false.
  useLayoutEffect(() => {
    if (open) return;
    if (phase.current === 'idle') {
      setMounted(false); // closed again before it was ever shown
      return;
    }
    if (phase.current !== 'open') return;
    phase.current = 'closing';
    drag.current?.stop();
    drag.current = null;
    clearTimeout(vetoTimer.current);
    const speed = flick.current;
    flick.current = 0;
    leave(speed);
  }, [open]);

  // Unmounted while shown (the page went away under it): don't leave the page locked.
  useEffect(
    () => () => {
      clearTimeout(exitTimer.current);
      clearTimeout(vetoTimer.current);
      drag.current?.stop();
      release();
    },
    [],
  );

  // Toasts render inside the newest open sheet. Leave the stack as soon as closing starts, so a
  // toast fired by the same tap ("Saved") lands on the page, not in the sheet on its way out.
  useLayoutEffect(() => {
    const d = dialog.current;
    if (!open || !mounted || !d) return;
    pushLayer(d);
    return () => popLayer(d);
  }, [open, mounted]);

  // ── dragging the grabber / header (phone) ──
  // A mouse that leaves the small header zone would stop sending it moves, so once a press starts
  // here the move/up listeners go on the window. Once the gesture is clearly a drag the header also
  // captures the pointer (which keeps the click that follows from landing on a button under it).

  const gripDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (desktopRef.current || phase.current !== 'open' || drag.current?.started) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    drag.current?.stop(); // a press that never reported its end
    const header = e.currentTarget;
    const move = (ev: PointerEvent) => gripMove(ev, header);
    const end = (ev: PointerEvent) => gripEnd(ev, ev.type === 'pointercancel');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    drag.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      started: false,
      base: 0,
      offset: 0,
      height: 0,
      trail: [],
      stop: () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', end);
        window.removeEventListener('pointercancel', end);
      },
    };
  };

  const gripMove = (e: PointerEvent, header: HTMLElement) => {
    const d = drag.current;
    const p = panel.current;
    const s = scrim.current;
    if (!d || !p || !s || e.pointerId !== d.id) return;
    const dy = e.clientY - d.y;
    if (!d.started) {
      if (Math.abs(dy) < 4 && Math.abs(e.clientX - d.x) < 4) return;
      if (Math.abs(e.clientX - d.x) > Math.abs(dy)) {
        d.stop(); // sideways: not a sheet drag
        drag.current = null;
        return;
      }
      // Take the panel where it is (it may still be rising) and hold it with an inline transform.
      d.started = true;
      d.base = offsetY(getComputedStyle(p).transform);
      d.height = p.offsetHeight + 16;
      stopAll(p, s);
      p.style.willChange = 'transform';
      try {
        header.setPointerCapture(e.pointerId);
      } catch {
        /* the pointer is already gone */
      }
    }
    const total = d.base + dy;
    d.offset = total >= 0 ? total : total * RUBBER_BAND;
    p.style.transform = `translateY(${d.offset}px)`;
    s.style.opacity = String(1 - Math.min(1, Math.max(0, d.offset) / d.height));
    d.trail.push({ t: e.timeStamp, y: e.clientY });
    if (d.trail.length > 6) d.trail.shift();
  };

  const gripEnd = (e: PointerEvent, cancelled: boolean) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    d.stop();
    drag.current = null;
    if (!d.started) return;
    const speed = cancelled ? 0 : speedOf(d.trail, e.timeStamp);
    if (!cancelled && (d.offset > DISMISS_PX || speed > DISMISS_SPEED)) {
      flick.current = Math.max(speed, 0.0001);
      onCloseRef.current();
      // If the parent doesn't close the sheet (it may refuse), don't leave it hanging half way down.
      clearTimeout(vetoTimer.current);
      vetoTimer.current = setTimeout(() => {
        flick.current = 0;
        if (phase.current === 'open') springBack();
      }, 120);
    } else springBack();
  };

  if (!mounted) return null;

  const large = view.size === 'large' && !desktop;
  const panelClass = desktop
    ? 'fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[min(560px,calc(100vw-48px))] max-h-[min(86vh,820px)] rounded-[26px]'
    : large
      ? 'fixed inset-x-0 bottom-0 top-[calc(var(--sat)+10px)] rounded-t-[var(--radius-sheet)]'
      : 'fixed inset-x-2 bottom-[calc(var(--sab)+8px)] max-h-[calc(100dvh-var(--sat)-var(--sab)-24px)] rounded-[var(--radius-sheet)]';

  return createPortal(
    <dialog
      ref={dialog}
      aria-labelledby={view.title && !view.bare ? titleId : undefined}
      aria-label={view.ariaLabel ?? (view.bare && typeof view.title === 'string' ? view.title : undefined)}
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-hidden border-0 bg-transparent p-0 text-ink backdrop:bg-transparent"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div ref={scrim} className="fixed inset-0 bg-[oklch(0.16_0.006_50/0.3)] dark:bg-[oklch(0_0_0/0.5)]" onClick={onClose} />
      <div
        ref={panel}
        tabIndex={-1}
        // Once the parent closes it, the sheet only animates away: a second tap on Save during the
        // exit must not save twice.
        inert={!open}
        className={`${panelClass} flex flex-col overflow-hidden bg-elevated shadow-[0_0_0_0.5px_var(--color-edge),0_30px_80px_-24px_oklch(0.12_0.01_50/0.5)] outline-none`}
      >
        <div
          ref={head}
          data-scrolled={scrolled ? '' : undefined}
          className="absolute inset-x-0 top-0 z-10 isolate touch-none select-none"
          onPointerDown={gripDown}
        >
          <div className="sheet-head-glass" aria-hidden />
          {!desktop ? (
            <div className="flex justify-center pt-2 pb-1" aria-hidden>
              <div className="h-[5px] w-9 rounded-full bg-ink-3/30" />
            </div>
          ) : null}
          {!view.bare ? (
            <div className="grid min-h-13 grid-cols-[1fr_auto_1fr] items-center px-2.5 pb-1">
              <div className="flex justify-start">{view.leading}</div>
              <h2 id={titleId} className="truncate px-2 text-center text-headline font-semibold">
                {view.title}
              </h2>
              <div className="flex justify-end">{view.trailing}</div>
            </div>
          ) : null}
        </div>
        {/* A floating sheet already sits above the home indicator; only a full-height one needs its inset. */}
        <div
          style={{ paddingTop: headH, scrollPaddingTop: headH }}
          onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 1)}
          className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${desktop ? '' : large ? 'pb-[max(16px,var(--sab))]' : 'pb-4'}`}
        >
          {view.children}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}

/** Header buttons for sheets: plain text (Cancel), or an ink pill for the sheet's main action (`strong`). */
export function SheetButton({
  children,
  onClick,
  strong,
  disabled,
  tone = 'tint',
}: {
  children: ReactNode;
  onClick: () => void;
  strong?: boolean;
  disabled?: boolean;
  tone?: 'tint' | 'bad';
}) {
  if (strong && tone !== 'bad')
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className="pressable relative mx-1 h-9 rounded-full bg-tint-fill px-4 text-subhead font-medium text-on-tint before:absolute before:inset-x-0 before:-inset-y-1 hover:opacity-90 disabled:opacity-30"
      >
        {children}
      </button>
    );
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`h-11 rounded-full px-3 text-body hover:opacity-70 active:opacity-55 disabled:opacity-35 ${strong ? 'font-semibold' : ''} ${tone === 'bad' ? 'text-bad' : 'text-ink-2'}`}
    >
      {children}
    </button>
  );
}

export interface Action {
  label: string;
  icon?: ReactNode;
  tone?: 'default' | 'destructive';
  onSelect: () => void;
}

/** iOS action sheet: a stack of choices plus a separate Cancel. */
export function ActionSheet({
  open,
  onClose,
  title,
  message,
  actions,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  message?: string;
  actions: Action[];
}) {
  return (
    <Sheet open={open} onClose={onClose} bare ariaLabel={title ?? 'Actions'}>
      <div className="px-3 pb-3">
        {title || message ? (
          <div className="px-3 pt-1 pb-3 text-center">
            {title ? <p className="text-subhead font-semibold">{title}</p> : null}
            {message ? <p className="mt-0.5 text-footnote text-ink-2">{message}</p> : null}
          </div>
        ) : null}
        <div className="card-flat overflow-hidden">
          {actions.map((a, i) => (
            <button
              key={a.label}
              type="button"
              onClick={() => {
                onClose();
                a.onSelect();
              }}
              className={[
                'flex h-[54px] w-full items-center justify-center gap-2 text-body transition-colors hover:bg-press/60 active:bg-press',
                i > 0 ? 'border-t-[0.5px] border-hairline' : '',
                a.tone === 'destructive' ? 'text-bad' : 'text-ink',
              ].join(' ')}
            >
              {a.icon}
              {a.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="card-flat mt-2 flex h-[54px] w-full items-center justify-center text-body font-semibold text-ink transition-colors hover:bg-press/60 active:bg-press"
        >
          Cancel
        </button>
      </div>
    </Sheet>
  );
}
