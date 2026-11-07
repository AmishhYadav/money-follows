// Add or edit a person: a name, and optionally a UPI ID (so "Pay via UPI" and the share page know
// where to send money), a phone number, a colour and a note.

import { useState } from 'react';
import { Archive, ArrowCounterClockwise, Trash } from '@phosphor-icons/react';
import { isValidVpa } from '@core/upi.ts';
import type { ColorName, Person } from '@core/types.ts';
import { useAllPeople } from './data';
import { remove, restore } from '@/data/store';
import { haptic } from '@/lib/haptics';
import { Button } from '@/ui/Button';
import { InlineInput } from '@/ui/Controls';
import { FieldRow, Section } from '@/ui/List';
import { ActionSheet, Sheet, SheetButton } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { ColorPicker } from '../categories/Pickers';
import { FormNote } from '../accounts/Form';
import { archivePerson, createPerson, deletePerson, isValidPhone, nextPersonColor, personUsage, updatePerson } from './data';
import { PersonAvatar } from './PersonAvatar';

interface Draft {
  name: string;
  upi: string;
  phone: string;
  emoji: string;
  note: string;
  color: ColorName;
}

const blank = (color: ColorName): Draft => ({ name: '', upi: '', phone: '', emoji: '', note: '', color });
const from = (p: Person): Draft => ({ name: p.name, upi: p.upi_id ?? '', phone: p.phone ?? '', emoji: p.emoji ?? '', note: p.note ?? '', color: p.color });

export function PersonSheet({
  open,
  onClose,
  person,
  onSaved,
  onDeleted,
}: {
  open: boolean;
  onClose: () => void;
  /** Editing this person; omit to add. */
  person?: Person | null;
  onSaved?: (p: Person) => void;
  onDeleted?: () => void;
}) {
  const all = useAllPeople();
  const [draft, setDraft] = useState<Draft>(() => (person ? from(person) : blank(nextPersonColor(all.length))));
  const [seen, setSeen] = useState(open);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // A fresh form each time the sheet opens.
  if (open !== seen) {
    setSeen(open);
    if (open) {
      setDraft(person ? from(person) : blank(nextPersonColor(all.length)));
      setError(null);
    }
  }
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const editing = !!person;
  const usage = person ? personUsage(person.id) : { entries: 0, groups: 0 };

  const save = () => {
    const name = draft.name.trim();
    if (!name) return setError('Give them a name.');
    if (all.some((p) => p.id !== person?.id && p.name.trim().toLowerCase() === name.toLowerCase())) return setError(`You already have a ${name}. Add a surname or initial to tell them apart.`);
    const upi = draft.upi.trim();
    if (upi && !isValidVpa(upi)) return setError('A UPI ID looks like name@bank.');
    if (draft.phone.trim() && !isValidPhone(draft.phone)) return setError('Enter a phone number with digits only, like +91 98765 43210.');
    const input = { name, upi_id: upi || null, phone: draft.phone.trim() || null, color: draft.color, emoji: draft.emoji.trim() || null, note: draft.note.trim() || null };
    haptic('success');
    if (person) {
      updatePerson(person.id, input);
      toast(`Saved ${name}`);
      onSaved?.({ ...person, ...input });
    } else {
      const created = createPerson(input);
      toast(`Added ${name}`, { action: { label: 'Undo', run: () => remove('people', created.id) } });
      onSaved?.(created);
    }
    onClose();
  };

  const toggleArchive = () => {
    if (!person) return;
    onClose();
    archivePerson(person.id, !person.archived);
    toast(person.archived ? `${person.name} is back in your lists` : `Archived ${person.name}. Their history stays.`, {
      action: { label: 'Undo', run: () => archivePerson(person.id, person.archived) },
    });
  };

  const doDelete = () => {
    if (!person) return;
    const stamp = deletePerson(person.id);
    if (!stamp) return;
    haptic('warning');
    onClose();
    onDeleted?.();
    toast(`Deleted ${person.name}`, { action: { label: 'Undo', run: () => restore('people', person.id) } });
  };

  const preview = { name: draft.name || 'New person', color: draft.color, emoji: draft.emoji.trim() || null };

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        size="large"
        title={editing ? 'Edit person' : 'New person'}
        leading={<SheetButton onClick={onClose}>Cancel</SheetButton>}
        trailing={
          <SheetButton strong onClick={save}>
            {editing ? 'Save' : 'Add'}
          </SheetButton>
        }
      >
        <form
          className="space-y-6 px-4 pt-2 pb-6"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="flex justify-center pt-1">
            <PersonAvatar person={preview} size={72} />
          </div>

          <Section>
            <FieldRow label="Name">
              <InlineInput value={draft.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} placeholder="Required" autoComplete="off" autoCapitalize="words" enterKeyHint="next" aria-label="Name" autoFocus={!editing} />
            </FieldRow>
            <FieldRow label="Emoji">
              <InlineInput value={draft.emoji} maxLength={8} onChange={(e) => set({ emoji: e.target.value })} placeholder="Optional" autoComplete="off" aria-label="Emoji" />
            </FieldRow>
          </Section>

          <div>
            <Section>
              <FieldRow label="UPI ID">
                <InlineInput
                  value={draft.upi}
                  onChange={(e) => set({ upi: e.target.value })}
                  placeholder="name@bank"
                  inputMode="email"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="next"
                  aria-label="UPI ID"
                />
              </FieldRow>
              <FieldRow label="Phone">
                <InlineInput value={draft.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="Optional" inputMode="tel" autoComplete="off" enterKeyHint="next" aria-label="Phone" />
              </FieldRow>
            </Section>
            <FormNote>With their UPI ID, “Pay via UPI” opens your payment app with the amount filled in.</FormNote>
          </div>

          <div>
            <p className="eyebrow mb-2 px-4">Colour</p>
            <div className="card-flat p-2">
              <ColorPicker value={draft.color} onChange={(color) => set({ color })} name="Colour" />
            </div>
          </div>

          <Section>
            <FieldRow label="Note">
              <InlineInput value={draft.note} maxLength={500} onChange={(e) => set({ note: e.target.value })} placeholder="Optional" enterKeyHint="done" aria-label="Note" />
            </FieldRow>
          </Section>

          {error ? (
            <p role="alert" className="px-1 text-subhead font-medium text-bad">
              {error}
            </p>
          ) : null}
          <button type="submit" hidden />

          {person ? (
            <div className="space-y-2 pt-2">
              <Button variant="gray" block icon={person.archived ? <ArrowCounterClockwise size={18} aria-hidden /> : <Archive size={18} aria-hidden />} onClick={toggleArchive}>
                {person.archived ? 'Bring back from archive' : 'Archive person'}
              </Button>
              <p className="px-2 text-center text-footnote text-ink-2">{person.archived ? 'They will show in pickers again.' : 'Hides them from pickers. Their history and balance stay.'}</p>
              {usage.entries === 0 ? (
                <Button variant="destructive" block icon={<Trash size={18} aria-hidden />} onClick={() => setConfirmDelete(true)}>
                  Delete person
                </Button>
              ) : (
                <p className="px-2 text-center text-footnote text-ink-2">
                  They are in {usage.entries} {usage.entries === 1 ? 'entry' : 'entries'}, so they can be archived but not deleted.
                </p>
              )}
            </div>
          ) : null}
        </form>
      </Sheet>
      <ActionSheet
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={person ? `Delete ${person.name}?` : undefined}
        message="They have no entries. You can undo this right after."
        actions={[{ label: 'Delete person', tone: 'destructive', onSelect: doDelete }]}
      />
    </>
  );
}
