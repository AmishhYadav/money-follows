// Categories: two levels, expense and income. Tap one to edit, merge or archive it; Reorder lets
// you drag (or use the arrow keys on a handle). The defaults are a starting point, not a rule.

import { useMemo, useState } from 'react';
import { CaretRight, Plus } from '@phosphor-icons/react';
import { plural } from '@core/format.ts';
import type { BudgetType, Category, CategoryKind } from '@core/types.ts';
import { useCategories, useTable } from '@/data/hooks';
import { Button, IconButton } from '@/ui/Button';
import { Segmented } from '@/ui/Controls';
import { Collapse } from '@/ui/Motion';
import { Section } from '@/ui/List';
import { Screen } from '@/ui/Screen';
import { PlateRow } from '../accounts/PlateRow';
import { CategorySheet } from './CategorySheet';
import { reorderCategories, usageByCategory } from './data';
import { ReorderList } from './ReorderList';

export const BUDGET_WORD: Record<BudgetType, string> = { fixed: 'Fixed', flexible: 'Flexible', non_monthly: 'Occasional' };

export function CategoriesScreen() {
  const all = useCategories({ archived: true });
  const txnRows = useTable('transactions');
  const lineRows = useTable('transaction_lines');
  const [kind, setKind] = useState<CategoryKind>('expense');
  const [reorder, setReorder] = useState(false);
  const [adding, setAdding] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const usage = useMemo(() => usageByCategory(), [txnRows, lineRows]);
  const { parents, kids, archived } = useMemo(() => {
    const live = all.filter((c) => !c.archived && c.kind === kind);
    const byParent = new Map<string, Category[]>();
    for (const c of live) if (c.parent_id) byParent.set(c.parent_id, [...(byParent.get(c.parent_id) ?? []), c]);
    return {
      parents: live.filter((c) => !c.parent_id),
      kids: byParent,
      archived: all.filter((c) => c.archived && c.kind === kind),
    };
  }, [all, kind]);

  const countOf = (c: Category) => (usage.get(c.id)?.total ?? 0) + (kids.get(c.id) ?? []).reduce((n, k) => n + (usage.get(k.id)?.total ?? 0), 0);
  const subtitleOf = (c: Category, withKids: boolean) => {
    const bits: string[] = [];
    if (c.kind === 'expense') bits.push(BUDGET_WORD[c.budget_type]);
    if (withKids) {
      const n = kids.get(c.id)?.length ?? 0;
      if (n) bits.push(plural(n, 'subcategory', 'subcategories'));
    }
    const used = withKids ? countOf(c) : (usage.get(c.id)?.total ?? 0);
    if (used) bits.push(plural(used, 'transaction'));
    return bits.join(' · ');
  };

  const childRows = (p: Category) =>
    (kids.get(p.id) ?? []).map((k) => (
      <PlateRow
        key={k.id}
        to={reorder ? undefined : `/settings/categories/${k.id}`}
        icon={k.icon}
        color={k.color}
        size="xs"
        title={k.name}
        subtitle={subtitleOf(k, false)}
        inset
        className={reorder ? 'border-t-[0.5px] border-hairline' : ''}
      />
    ));

  return (
    <Screen
      title="Categories"
      large={false}
      back
      backTo="/settings"
      width="wide"
      toolbar={
        <Segmented<CategoryKind>
          label="Kind"
          value={kind}
          onChange={(v) => {
            setKind(v);
            setReorder(false);
          }}
          options={[
            { value: 'expense', label: 'Expenses' },
            { value: 'income', label: 'Income' },
          ]}
        />
      }
      trailing={
        <>
          {parents.length > 1 || (kids.size > 0 && parents.length > 0) ? (
            <button type="button" onClick={() => setReorder((r) => !r)} className="h-11 rounded-full px-3 text-body font-medium text-tint hover:opacity-70">
              {reorder ? 'Done' : 'Reorder'}
            </button>
          ) : null}
          <IconButton label={`Add ${kind} category`} onClick={() => setAdding(true)}>
            <Plus size={22} weight="bold" />
          </IconButton>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {reorder ? <p className="px-1 text-footnote text-ink-2">Drag a handle, or focus it and press the up or down arrow.</p> : null}

        {parents.length === 0 ? (
          <div className="card flex flex-col items-center px-6 py-10 text-center">
            <h2 className="type-display text-title2">No {kind} categories</h2>
            <p className="mt-1 mb-5 max-w-[32ch] text-subhead text-ink-2">Add one, or bring one back from the archive.</p>
            <Button onClick={() => setAdding(true)} icon={<Plus size={18} weight="bold" aria-hidden />}>
              Add a category
            </Button>
          </div>
        ) : reorder ? (
          <div className="card-flat overflow-hidden">
            <ReorderList
              items={parents}
              nameOf={(c) => c.name}
              onReorder={reorderCategories}
              renderItem={(p, handle) => (
                <div>
                  <PlateRow icon={p.icon} color={p.color} size="md" title={p.name} subtitle={subtitleOf(p, true)} leading={handle} />
                  {(kids.get(p.id)?.length ?? 0) > 1 ? (
                    <div className="border-t-[0.5px] border-hairline pl-10">
                      <ReorderList items={kids.get(p.id) ?? []} nameOf={(c) => c.name} onReorder={reorderCategories} renderItem={(k, h) => <PlateRow icon={k.icon} color={k.color} size="xs" title={k.name} leading={h} />} />
                    </div>
                  ) : (
                    childRows(p)
                  )}
                </div>
              )}
            />
          </div>
        ) : (
          <div className="grid gap-5 lg:grid-cols-2 lg:items-start">
            {parents.map((p) => (
              <div key={p.id} className="card-flat overflow-hidden">
                <PlateRow to={`/settings/categories/${p.id}`} icon={p.icon} color={p.color} size="md" title={p.name} subtitle={subtitleOf(p, true)} className="row" />
                {childRows(p)}
              </div>
            ))}
          </div>
        )}

        {archived.length ? (
          <div>
            <button
              type="button"
              aria-expanded={showArchived}
              onClick={() => setShowArchived((v) => !v)}
              className="flex h-11 items-center gap-1 px-4 text-subhead font-medium text-ink-2"
            >
              Archived ({archived.length})
              <CaretRight size={13} weight="bold" className={`transition-transform duration-200 ${showArchived ? 'rotate-90' : ''}`} aria-hidden />
            </button>
            <Collapse show={showArchived}>
              <Section footer="Archived categories keep their history and leave the pickers.">
                {archived.map((c) => (
                  <PlateRow key={c.id} to={`/settings/categories/${c.id}`} icon={c.icon} color={c.color} dim title={c.name} subtitle={c.parent_id ? 'Subcategory' : undefined} />
                ))}
              </Section>
            </Collapse>
          </div>
        ) : null}
      </div>
      <CategorySheet open={adding} onClose={() => setAdding(false)} kind={kind} />
    </Screen>
  );
}
