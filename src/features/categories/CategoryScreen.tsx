// One category: how much it holds, its subcategories, and the things you do to it as a whole:
// edit, merge into another, archive, delete. Merging and deleting show the count before they move
// anything, and one Undo puts it all back.

import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Archive, ArrowCounterClockwise, GitMerge, PencilSimple, Plus, Trash } from '@phosphor-icons/react';
import { plural } from '@core/format.ts';
import type { Category } from '@core/types.ts';
import { useCategories, useTable } from '@/data/hooks';
import { restore } from '@/data/store';
import { haptic } from '@/lib/haptics';
import { useBack } from '@/lib/nav';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { IconButton } from '@/ui/Button';
import { Row, Section } from '@/ui/List';
import { Screen } from '@/ui/Screen';
import { ActionSheet } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { PlateRow } from '../accounts/PlateRow';
import { BUDGET_WORD } from './CategoriesScreen';
import { CategorySheet } from './CategorySheet';
import { MergeSheet } from './MergeSheet';
import { categoryUsage, deleteUnusedCategory, setCategoryArchived, undoCategoryArchived } from './data';

export function CategoryScreen() {
  const { id = '' } = useParams();
  const rows = useTable('categories');
  const category = rows[id];
  if (!category || category.deleted_at) {
    return (
      <Screen title="Category" large={false} back backTo="/settings/categories">
        <div className="card px-6 py-10 text-center">
          <h2 className="type-display text-title2">That category is gone</h2>
          <p className="mt-1 mb-5 text-subhead text-ink-2">It may have been merged or deleted.</p>
          <Link to="/settings/categories" className="inline-flex h-11 items-center rounded-full bg-tint-fill px-5 text-callout font-medium text-on-tint">
            See all categories
          </Link>
        </div>
      </Screen>
    );
  }
  return <Detail category={category} />;
}

function Detail({ category }: { category: Category }) {
  const goBack = useBack('/settings/categories');
  const all = useCategories({ archived: true });
  const parent = category.parent_id ? all.find((c) => c.id === category.parent_id) : undefined;
  const kids = useMemo(() => all.filter((c) => c.parent_id === category.id), [all, category.id]);
  // Counts follow the store while this screen is open.
  const txnRows = useTable('transactions');
  const lineRows = useTable('transaction_lines');
  const own = useMemo(() => categoryUsage(category.id), [category.id, txnRows, lineRows]);
  const withKids = useMemo(() => categoryUsage(category.id, true), [category.id, txnRows, lineRows, all]);

  const [editing, setEditing] = useState(false);
  const [addingSub, setAddingSub] = useState(false);
  const [merge, setMerge] = useState<'merge' | 'delete' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const archive = () => {
    haptic();
    const changing = !category.archived;
    const ids = setCategoryArchived(category.id, changing);
    toast(changing ? `Archived ${category.name}. Its history stays.` : `${category.name} is back in your pickers`, {
      action: { label: 'Undo', run: () => undoCategoryArchived(ids, changing) },
    });
  };

  const del = () => {
    if (withKids.total > 0) return setMerge('delete');
    setConfirmDelete(true);
  };
  const doDelete = () => {
    const stamp = deleteUnusedCategory(category.id);
    if (!stamp) return;
    haptic('warning');
    goBack();
    toast(`Deleted ${category.name}`, { action: { label: 'Undo', run: () => restore('categories', category.id) } });
  };

  const sub = !!category.parent_id;
  return (
    <Screen
      title={category.name}
      large={false}
      back
      backTo="/settings/categories"
      trailing={
        <IconButton label="Edit category" onClick={() => setEditing(true)}>
          <PencilSimple size={22} />
        </IconButton>
      }
    >
      <div className="flex flex-col gap-5">
        <section className="hero flex items-center gap-4 p-5" aria-label="Category">
          <CategoryIcon icon={category.icon} color={category.color} size="xl" />
          <div className="min-w-0">
            <h2 className="type-display truncate text-title1">{category.name}</h2>
            <p className="text-subhead text-ink-2">
              {category.kind === 'expense' ? 'Expense' : 'Income'}
              {sub && parent ? ` · under ${parent.name}` : ''}
              {category.kind === 'expense' ? ` · ${BUDGET_WORD[category.budget_type]}` : ''}
              {category.archived ? ' · Archived' : ''}
            </p>
            <p className="mt-1 text-subhead text-ink-2">
              {own.total === 0 ? 'No transactions yet' : plural(own.transactions, 'transaction')}
              {own.lines ? ` and ${plural(own.lines, 'split line')}` : ''}
              {!sub && kids.length && withKids.total > own.total ? ` · ${plural(withKids.total, 'in all')}` : ''}
            </p>
          </div>
        </section>

        {!sub ? (
          <Section title="Subcategories" footer={kids.length === 0 ? 'Subcategories split a category up, like Food into Chai and Eating out.' : undefined}>
            {kids.map((k) => (
              <PlateRow key={k.id} to={`/settings/categories/${k.id}`} icon={k.icon} color={k.color} size="xs" dim={k.archived} title={k.name} subtitle={k.archived ? 'Archived' : undefined} />
            ))}
            <Row title="Add subcategory" tone="tint" icon={<Plus size={16} weight="bold" aria-hidden />} onClick={() => setAddingSub(true)} />
          </Section>
        ) : null}

        <Section title="Manage" footer="Archiving hides it from pickers and keeps every past transaction. Merging and deleting move transactions to another category first.">
          <Row title="Merge into another category" icon={<GitMerge size={16} aria-hidden />} chevron onClick={() => setMerge('merge')} />
          <Row
            title={category.archived ? 'Bring back from archive' : 'Archive'}
            icon={category.archived ? <ArrowCounterClockwise size={16} aria-hidden /> : <Archive size={16} aria-hidden />}
            onClick={archive}
          />
          <Row title="Delete" tone="destructive" icon={<Trash size={16} aria-hidden />} onClick={del} />
        </Section>
      </div>

      <CategorySheet open={editing} onClose={() => setEditing(false)} category={category} />
      <CategorySheet open={addingSub} onClose={() => setAddingSub(false)} parent={category} />
      <MergeSheet open={merge !== null} onClose={() => setMerge(null)} source={category} mode={merge ?? 'merge'} onDone={goBack} />
      <ActionSheet
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete “${category.name}”?`}
        message="Nothing uses it. You can undo this right after."
        actions={[{ label: 'Delete category', tone: 'destructive', onSelect: doDelete }]}
      />
    </Screen>
  );
}
