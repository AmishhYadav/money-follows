// Category choosing, shared by Quick Add, the review inbox and bulk edit. `CategoryPicker` is the
// inline grid of likely categories with "All categories" under it; `CategorySheet` is the full list
// (parents with their children), usable on its own.

import { useMemo } from 'react';
import { SquaresFour } from '@phosphor-icons/react';
import type { Category, CategoryKind } from '@core/types.ts';
import { useCategories } from '@/data/hooks';
import { haptic } from '@/lib/haptics';
import { Sheet } from '@/ui/Sheet';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { useState } from 'react';

export function CategoryPicker({
  kind,
  value,
  onChange,
  suggestions,
  nudge,
}: {
  kind: CategoryKind;
  value: string | null;
  onChange: (id: string | null) => void;
  /** Category ids to show first, best first (see core/predict.ts). Defaults to the categories' own order. */
  suggestions?: string[];
  /** Asks the person to pick: the grid pulses and the hint shows. */
  nudge?: boolean;
}) {
  const categories = useCategories();
  const [all, setAll] = useState(false);
  const pool = useMemo(() => categories.filter((c) => c.kind === kind), [categories, kind]);
  const byId = useMemo(() => new Map(pool.map((c) => [c.id, c])), [pool]);

  const shown = useMemo(() => {
    const ranked = (suggestions ?? pool.map((c) => c.id)).map((id) => byId.get(id)).filter((c): c is Category => !!c).slice(0, 8);
    // A category chosen from "All" joins the grid in place of the last suggestion.
    if (!value || ranked.some((c) => c.id === value)) return ranked;
    const chosen = byId.get(value);
    return chosen ? [...ranked.slice(0, 7), chosen] : ranked;
  }, [suggestions, pool, byId, value]);

  return (
    <div className={`px-3 pt-4 ${nudge ? 'm-nudge' : ''}`} role="radiogroup" aria-label="Category">
      <div className="grid grid-cols-4 gap-y-1">
        {shown.map((c) => {
          const on = c.id === value;
          return (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={on}
              data-c={c.color}
              onClick={() => {
                haptic();
                onChange(on ? null : c.id);
              }}
              className={`flex flex-col items-center gap-1.5 rounded-[16px] px-1 py-2 transition-colors duration-150 ${on ? 'bg-[var(--c-soft)]' : 'active:bg-press'}`}
            >
              <span className={`rounded-[13px] p-[2px] transition-shadow duration-150 ${on ? 'shadow-[0_0_0_2px_var(--c)]' : ''}`}>
                <CategoryIcon icon={c.icon} color={c.color} size="md" />
              </span>
              <span className={`w-full truncate text-center text-caption ${on ? 'font-semibold text-[var(--c-ink)]' : 'text-ink-2'}`}>{c.name}</span>
            </button>
          );
        })}
      </div>
      <div className="mt-1 flex items-center justify-between px-2">
        <p className={`text-footnote ${nudge ? 'font-medium text-warn' : 'text-ink-3'}`} role={nudge ? 'alert' : undefined}>
          {nudge ? 'Pick a category' : ' '}
        </p>
        <button type="button" onClick={() => setAll(true)} className="flex h-11 items-center gap-1 rounded-full px-2 text-subhead font-medium text-tint">
          <SquaresFour size={16} weight="bold" aria-hidden />
          All categories
        </button>
      </div>
      <CategorySheet
        open={all}
        onClose={() => setAll(false)}
        kind={kind}
        value={value}
        onPick={(id) => {
          onChange(id);
          setAll(false);
        }}
      />
    </div>
  );
}

/** Every category as a grid, parents first with their children after. Leave `kind` off to list both kinds. */
export function CategorySheet({
  open,
  onClose,
  kind,
  value,
  onPick,
  title = 'Categories',
}: {
  open: boolean;
  onClose: () => void;
  kind?: CategoryKind;
  value: string | null;
  onPick: (id: string) => void;
  title?: string;
}) {
  const categories = useCategories();
  const groups = useMemo(() => {
    const pool = kind ? categories.filter((c) => c.kind === kind) : categories;
    return pool.filter((c) => !c.parent_id).map((p) => ({ parent: p, kids: pool.filter((c) => c.parent_id === p.id) }));
  }, [categories, kind]);
  return (
    <Sheet open={open} onClose={onClose} title={title} size="large">
      <div className="px-4 pb-6">
        {groups.map(({ parent, kids }) => (
          <section key={parent.id} className="mt-3" aria-label={parent.name}>
            <div className="grid grid-cols-4 gap-y-1">
              {[parent, ...kids].map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    haptic();
                    onPick(c.id);
                  }}
                  aria-pressed={c.id === value}
                  className={`flex min-h-[44px] flex-col items-center gap-1.5 rounded-[16px] px-1 py-2 ${c.id === value ? 'bg-tint-soft' : 'active:bg-press'}`}
                >
                  <CategoryIcon icon={c.icon} color={c.color} size="md" soft={c.id !== parent.id} />
                  <span className={`w-full truncate text-center text-caption ${c.id === parent.id || c.id === value ? 'font-semibold' : 'text-ink-2'}`}>{c.name}</span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </Sheet>
  );
}
