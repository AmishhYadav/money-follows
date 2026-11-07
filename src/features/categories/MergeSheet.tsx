// Merge a category into another, or delete one that has transactions. Both move the same things,
// so both start by showing the count and ask where it goes. One undo puts everything back.

import { useMemo, useState } from 'react';
import { Check } from '@phosphor-icons/react';
import { plural } from '@core/format.ts';
import type { Category } from '@core/types.ts';
import { useCategories, useTable } from '@/data/hooks';
import { haptic } from '@/lib/haptics';
import { Segmented } from '@/ui/Controls';
import { Sheet, SheetButton } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { PlateRow } from '../accounts/PlateRow';
import { categoryUsage, mergeBlocker, mergeCategory, planMerge, type ChildrenPlan } from './data';

export function MergeSheet({
  open,
  onClose,
  source,
  mode,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  source: Category;
  mode: 'merge' | 'delete';
  /** The source category is gone: leave its screen. */
  onDone?: () => void;
}) {
  const cats = useCategories();
  // Counts below are read from the store; subscribing keeps them current while the sheet is open.
  useTable('transactions');
  const [targetId, setTargetId] = useState<string | null>(null);
  const [children, setChildren] = useState<ChildrenPlan>('keep');
  const [seen, setSeen] = useState(open);
  if (open !== seen) {
    setSeen(open);
    if (open) {
      setTargetId(null);
      setChildren('keep');
    }
  }

  const hasKids = cats.some((c) => c.parent_id === source.id);
  const { parents, kidsOf } = useMemo(() => {
    const ok = (c: Category) => c.kind === source.kind && !mergeBlocker(source.id, c.id) && !c.archived;
    const top = cats.filter((c) => !c.parent_id && c.kind === source.kind);
    const kids = new Map<string, Category[]>();
    for (const c of cats) if (c.parent_id) kids.set(c.parent_id, [...(kids.get(c.parent_id) ?? []), c]);
    return { parents: top.map((p) => ({ p, ok: ok(p) })), kidsOf: (id: string) => (kids.get(id) ?? []).filter(ok) };
  }, [cats, source.kind, source.id]);

  const target = targetId ? cats.find((c) => c.id === targetId) : undefined;
  const effectiveChildren: ChildrenPlan = mode === 'delete' ? 'absorb' : children;
  const plan = target ? planMerge(source.id, target.id, effectiveChildren) : null;
  const total = categoryUsage(source.id, effectiveChildren === 'absorb' || !!target?.parent_id).total;
  const needsTarget = mode === 'merge' || total > 0;
  const topTarget = !!target && !target.parent_id;

  const confirm = () => {
    if (!target) return;
    const res = mergeCategory(source.id, target.id, effectiveChildren);
    if (!res) return;
    haptic('success');
    onClose();
    onDone?.();
    const c = res.plan.counts;
    const moved = c.transactions + c.lines;
    const msg =
      mode === 'delete'
        ? `Deleted ${source.name}. ${plural(moved, 'entry', 'entries')} moved to ${target.name}.`
        : `Merged ${source.name} into ${target.name}. ${plural(moved, 'entry', 'entries')} moved.`;
    toast(msg, { action: { label: 'Undo', run: res.undo }, duration: 7000 });
  };

  const pick = (id: string) => {
    haptic();
    setTargetId(id);
  };

  const row = (c: Category, inset = false) => (
    <PlateRow
      key={c.id}
      icon={c.icon}
      color={c.color}
      size={inset ? 'xs' : 'sm'}
      inset={inset}
      title={c.name}
      pressed={c.id === targetId}
      onClick={() => pick(c.id)}
      trailing={c.id === targetId ? <Check size={18} weight="bold" className="text-tint" aria-hidden /> : <span className="size-[18px]" aria-hidden />}
    />
  );

  const parts: string[] = [];
  if (plan) {
    const k = plan.counts;
    if (k.transactions) parts.push(plural(k.transactions, 'transaction'));
    if (k.lines) parts.push(plural(k.lines, 'split line'));
    if (k.budgets) parts.push('its budget');
    if (k.others) parts.push(`${plural(k.others, 'payee memory', 'payee memories')}, recurring rules and templates`);
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="large"
      title={mode === 'delete' ? 'Delete category' : 'Merge category'}
      leading={<SheetButton onClick={onClose}>Cancel</SheetButton>}
      trailing={
        <SheetButton strong tone={mode === 'delete' ? 'bad' : 'tint'} onClick={confirm} disabled={needsTarget && !target}>
          {mode === 'delete' ? 'Delete' : 'Merge'}
        </SheetButton>
      }
    >
      <div className="space-y-5 px-4 pt-2 pb-6">
        <p className="px-1 text-body">
          {mode === 'delete' ? (
            <>
              <span className="font-semibold">{source.name}</span> has {plural(total, 'transaction')}
              {hasKids ? ' (counting its subcategories)' : ''}. Choose where they go before it is deleted.
            </>
          ) : (
            <>
              Move everything in <span className="font-semibold">{source.name}</span> into another {source.kind} category. {source.name} is deleted afterwards.
            </>
          )}
        </p>

        {mode === 'merge' && hasKids && topTarget ? (
          <div>
            <Segmented<ChildrenPlan>
              label="Subcategories"
              value={children}
              onChange={setChildren}
              options={[
                { value: 'keep', label: 'Keep subcategories' },
                { value: 'absorb', label: 'Merge them in' },
              ]}
            />
            <p className="mt-1.5 px-1 text-footnote text-ink-2">
              {children === 'keep' ? `${source.name}’s subcategories move under ${target?.name}.` : 'Their transactions move too, and they are removed.'}
            </p>
          </div>
        ) : null}

        <div aria-live="polite">
          {target && plan ? (
            <div className="card p-4">
              <p className="text-footnote font-medium text-ink-2">What happens</p>
              <p className="mt-1 text-body">
                {parts.length ? (
                  <>
                    {parts.join(', ')} move to <span className="font-semibold">{target.name}</span>.
                  </>
                ) : (
                  <>Nothing uses {source.name}, so nothing moves.</>
                )}
              </p>
              <p className="mt-2 text-footnote text-ink-2">You can undo this right after.</p>
            </div>
          ) : null}
        </div>
        <div className="card-flat overflow-hidden" role="group" aria-label="Move into">
          {parents.map(({ p, ok }) => (
            <div key={p.id}>
              {ok ? row(p) : null}
              {kidsOf(p.id).map((k) => row(k, true))}
            </div>
          ))}
          {parents.every(({ p, ok }) => !ok && kidsOf(p.id).length === 0) ? <p className="px-4 py-4 text-subhead text-ink-2">No other {source.kind} categories to move into.</p> : null}
        </div>

      </div>
    </Sheet>
  );
}
