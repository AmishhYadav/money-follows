// Add or edit a category or subcategory: name, icon, colour and how it is budgeted. Kind and
// place in the tree are fixed once it exists, since they decide what its past transactions mean.

import { useState } from 'react';
import type { BudgetType, Category, CategoryKind, ColorName } from '@core/types.ts';
import { remove } from '@/data/store';
import { haptic } from '@/lib/haptics';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { InlineInput, Segmented } from '@/ui/Controls';
import { FieldRow, Section } from '@/ui/List';
import { Sheet, SheetButton } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { FormNote } from '../accounts/Form';
import { createCategory, updateCategory } from './data';
import { ColorPicker, IconPicker } from './Pickers';

const BUDGET_COPY: Record<BudgetType, { label: string; hint: string }> = {
  fixed: { label: 'Fixed', hint: 'The same amount each month, like rent or a subscription.' },
  flexible: { label: 'Flexible', hint: 'Changes with your life, like food or transport.' },
  non_monthly: { label: 'Occasional', hint: 'Big costs that come now and then, like fees or trips.' },
};

interface Draft {
  name: string;
  kind: CategoryKind;
  icon: string;
  color: ColorName;
  budget: BudgetType;
}

function initial(category: Category | null | undefined, parent: Category | null | undefined, kind: CategoryKind): Draft {
  if (category) return { name: category.name, kind: category.kind, icon: category.icon, color: category.color, budget: category.budget_type };
  if (parent) return { name: '', kind: parent.kind, icon: parent.icon, color: parent.color, budget: parent.budget_type };
  return { name: '', kind, icon: 'tag', color: 'blue', budget: 'flexible' };
}

export function CategorySheet({
  open,
  onClose,
  category,
  parent,
  kind = 'expense',
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  /** Editing this one; omit to add. */
  category?: Category | null;
  /** Adding a subcategory under this one. */
  parent?: Category | null;
  /** Kind for a new top-level category. */
  kind?: CategoryKind;
  onSaved?: (c: Category) => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => initial(category, parent, kind));
  const [seen, setSeen] = useState(open);
  const [error, setError] = useState<string | null>(null);
  if (open !== seen) {
    setSeen(open);
    if (open) {
      setDraft(initial(category, parent, kind));
      setError(null);
    }
  }
  const set = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));
  const editing = !!category;
  const sub = editing ? !!category?.parent_id : !!parent;

  const save = () => {
    const name = draft.name.trim();
    if (!name) return setError('Give the category a name.');
    haptic('success');
    if (category) {
      updateCategory(category.id, { name, icon: draft.icon, color: draft.color, budget_type: draft.budget });
      toast(`Saved ${name}`);
      onSaved?.(category);
    } else {
      const created = createCategory({ name, kind: draft.kind, parent_id: parent?.id ?? null, icon: draft.icon, color: draft.color, budget_type: draft.budget });
      toast(`Added ${name}`, { action: { label: 'Undo', run: () => remove('categories', created.id) } });
      onSaved?.(created);
    }
    onClose();
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="large"
      title={editing ? (sub ? 'Edit subcategory' : 'Edit category') : parent ? `New under ${parent.name}` : 'New category'}
      leading={<SheetButton onClick={onClose}>Cancel</SheetButton>}
      trailing={
        <SheetButton strong onClick={save}>
          {editing ? 'Save' : 'Add'}
        </SheetButton>
      }
    >
      <div className="space-y-6 px-4 pt-2 pb-6">
        <div className="flex justify-center py-1">
          <CategoryIcon icon={draft.icon} color={draft.color} size="xl" />
        </div>
        <Section>
          <FieldRow label="Name">
            <InlineInput value={draft.name} maxLength={40} onChange={(e) => set({ name: e.target.value })} placeholder="Coffee, Gym, Pocket money" autoComplete="off" autoFocus={!editing} />
          </FieldRow>
        </Section>

        {!editing && !parent ? (
          <div>
            <Segmented<CategoryKind>
              label="Kind"
              value={draft.kind}
              onChange={(v) => set({ kind: v })}
              options={[
                { value: 'expense', label: 'Expense' },
                { value: 'income', label: 'Income' },
              ]}
            />
            <FormNote>{draft.kind === 'expense' ? 'Money you spend. Refunds in this category come off its total.' : 'Money you receive.'}</FormNote>
          </div>
        ) : null}

        {draft.kind === 'expense' ? (
          <div>
            <p className="eyebrow mb-2 px-4">How you budget it</p>
            <Segmented<BudgetType>
              label="Budget type"
              value={draft.budget}
              onChange={(v) => set({ budget: v })}
              options={(Object.keys(BUDGET_COPY) as BudgetType[]).map((k) => ({ value: k, label: BUDGET_COPY[k].label }))}
            />
            <FormNote>{BUDGET_COPY[draft.budget].hint}</FormNote>
          </div>
        ) : null}

        <div>
          <p className="eyebrow mb-2 px-4">Colour</p>
          <div className="card-flat p-2">
            <ColorPicker value={draft.color} onChange={(color) => set({ color })} name="Category colour" />
          </div>
        </div>

        <div>
          <p className="eyebrow mb-2 px-4">Icon</p>
          <div className="card-flat p-3">
            <IconPicker value={draft.icon} color={draft.color} onChange={(icon) => set({ icon })} />
          </div>
        </div>

        {error ? (
          <p role="alert" className="px-1 text-subhead font-medium text-bad">
            {error}
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}
