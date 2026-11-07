// Add or edit a payment mode: a name and an icon. Built-in modes (UPI, cash…) can be renamed and
// archived; only custom ones can be deleted, and only when nothing uses them.

import { useState } from 'react';
import { Archive, ArrowCounterClockwise, Trash } from '@phosphor-icons/react';
import type { PaymentMode } from '@core/types.ts';
import { haptic } from '@/lib/haptics';
import { Button } from '@/ui/Button';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { InlineInput } from '@/ui/Controls';
import { FieldRow, Section } from '@/ui/List';
import { ActionSheet, Sheet, SheetButton } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { remove, restore } from '@/data/store';
import { FormNote } from '../accounts/Form';
import { createMode, deleteMode, modeUsage, setModeArchived, updateMode } from './data';
import { IconPicker } from './Pickers';

export function ModeSheet({ open, onClose, mode }: { open: boolean; onClose: () => void; mode?: PaymentMode | null }) {
  const [name, setName] = useState(mode?.name ?? '');
  const [icon, setIcon] = useState(mode?.icon ?? 'credit-card');
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [seen, setSeen] = useState(open);
  if (open !== seen) {
    setSeen(open);
    if (open) {
      setName(mode?.name ?? '');
      setIcon(mode?.icon ?? 'credit-card');
      setError(null);
    }
  }
  const usage = mode ? modeUsage(mode.id) : { transactions: 0, accounts: 0, total: 0 };

  const save = () => {
    const n = name.trim();
    if (!n) return setError('Give the mode a name.');
    haptic('success');
    if (mode) {
      updateMode(mode.id, n, icon);
      toast(`Saved ${n}`);
    } else {
      const created = createMode(n, icon);
      toast(`Added ${n}`, { action: { label: 'Undo', run: () => remove('payment_modes', created.id) } });
    }
    onClose();
  };

  const toggleArchive = () => {
    if (!mode) return;
    const next = !mode.archived;
    setModeArchived(mode.id, next);
    onClose();
    toast(next ? `Archived ${mode.name}` : `${mode.name} is back`, { action: { label: 'Undo', run: () => setModeArchived(mode.id, !next) } });
  };

  const doDelete = () => {
    if (!mode) return;
    const stamp = deleteMode(mode.id);
    if (!stamp) return;
    haptic('warning');
    onClose();
    toast(`Deleted ${mode.name}`, { action: { label: 'Undo', run: () => restore('payment_modes', mode.id) } });
  };

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        size="large"
        title={mode ? 'Edit payment mode' : 'New payment mode'}
        leading={<SheetButton onClick={onClose}>Cancel</SheetButton>}
        trailing={
          <SheetButton strong onClick={save}>
            {mode ? 'Save' : 'Add'}
          </SheetButton>
        }
      >
        <div className="space-y-6 px-4 pt-2 pb-6">
          <div className="flex justify-center py-1">
            <CategoryIcon icon={icon} color="gray" size="xl" soft />
          </div>
          <Section>
            <FieldRow label="Name">
              <InlineInput value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Gift card, EMI card" autoComplete="off" autoFocus={!mode} />
            </FieldRow>
          </Section>
          <div>
            <p className="eyebrow mb-2 px-4">Icon</p>
            <div className="card-flat p-3">
              <IconPicker value={icon} color="gray" onChange={setIcon} />
            </div>
          </div>
          {error ? (
            <p role="alert" className="px-1 text-subhead font-medium text-bad">
              {error}
            </p>
          ) : null}
          {mode ? (
            <div className="space-y-2 pt-2">
              <Button variant="gray" block icon={mode.archived ? <ArrowCounterClockwise size={18} aria-hidden /> : <Archive size={18} aria-hidden />} onClick={toggleArchive}>
                {mode.archived ? 'Bring back from archive' : 'Archive'}
              </Button>
              <FormNote>{mode.archived ? 'It will show in Quick Add again.' : 'Hides it from Quick Add. Transactions that used it keep it.'}</FormNote>
              {mode.key === 'custom' && usage.total === 0 ? (
                <Button variant="destructive" block icon={<Trash size={18} aria-hidden />} onClick={() => setConfirm(true)}>
                  Delete mode
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </Sheet>
      <ActionSheet
        open={confirm}
        onClose={() => setConfirm(false)}
        title={mode ? `Delete “${mode.name}”?` : undefined}
        message="Nothing uses it. You can undo this right after."
        actions={[{ label: 'Delete mode', tone: 'destructive', onSelect: doDelete }]}
      />
    </>
  );
}
