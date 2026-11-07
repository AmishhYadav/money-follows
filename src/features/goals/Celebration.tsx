// "Goal reached": the jar fills, a soft bloom in the goal's colour, a check draws, the words appear,
// one success haptic. Plays once per goal (the caller writes celebrated_at through `onDone`, at the
// start so a reload mid-animation can't replay it). Reduce Motion: a plain crossfade to the full
// jar and the check, no particles, no waves.

import { useEffect, useRef, useState } from 'react';
import type { Goal } from '@core/types.ts';
import { haptic } from '@/lib/haptics';
import { prefersReducedMotion } from '@/lib/platform';
import { DrawCheck } from '@/ui/Motion';
import { Bloom } from '@/ui/fx/Bloom';
import { LiquidFill } from '@/ui/fx/LiquidFill';
import { Amount } from '@/ui/Amount';
import { Button } from '@/ui/Button';

export function Celebration({ goal, saved, onDone, onClose }: { goal: Goal; saved: number; onDone: () => void; onClose: () => void }) {
  const reduce = useRef(prefersReducedMotion()).current;
  const [level, setLevel] = useState(reduce ? 1 : 0.82);
  const [stage, setStage] = useState<'fill' | 'done'>(reduce ? 'done' : 'fill');
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    doneRef.current();
    if (reduce) {
      haptic('success');
      return;
    }
    const raf = requestAnimationFrame(() => setLevel(1));
    // The bloom and the check land as the liquid reaches the top.
    const t = setTimeout(() => {
      setStage('done');
      haptic('success');
    }, 900);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
    };
  }, [reduce]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="goal-reached-title"
      className={`fixed inset-0 z-[70] grid place-items-center bg-bg/92 px-8 animate-[fade-in_280ms_var(--ease-out)_both]`}
      onClick={onClose}
    >
      <div className="flex max-w-sm flex-col items-center text-center" onClick={(e) => e.stopPropagation()}>
        <div className="relative grid size-[200px] place-items-center">
          {stage === 'done' ? <Bloom trigger={goal.id} color={goal.color} radius={120} count={18} /> : null}
          {stage === 'done' && !reduce ? <span data-c={goal.color} className="m-halo" aria-hidden /> : null}
          <LiquidFill value={level} color={goal.color} size={168} shape="circle" label={`${goal.name}, full`}>
            <span className="grid size-16 place-items-center rounded-full bg-surface/85 text-good shadow-sm">
              {stage === 'done' ? <DrawCheck className="size-9" strokeWidth={2.8} /> : goal.emoji ? <span className="text-[30px]" aria-hidden>{goal.emoji}</span> : null}
            </span>
          </LiquidFill>
        </div>
        <h2 id="goal-reached-title" className={`type-display mt-6 text-[34px] leading-tight ${stage === 'done' ? (reduce ? '' : 'm-pop-in') : 'opacity-0'}`}>
          Goal reached
        </h2>
        <p className={`mt-2 text-body text-ink-2 ${stage === 'done' ? (reduce ? '' : 'm-pop-in') : 'opacity-0'}`}>
          {goal.emoji ? `${goal.emoji} ` : ''}
          {goal.name}: <Amount value={saved} currency={goal.currency} size="inherit" tone={false} className="font-semibold text-ink" /> saved.
        </p>
        <Button className={`mt-8 min-w-40 ${stage === 'done' ? '' : 'invisible'}`} size="lg" onClick={onClose} autoFocus>
          Done
        </Button>
      </div>
    </div>
  );
}
