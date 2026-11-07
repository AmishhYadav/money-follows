// Add or edit a group or trip: a name, who is in it, and the dates. The owner is always in.

import { useState } from 'react';
import { Archive, ArrowCounterClockwise, Plus, Trash, X } from '@phosphor-icons/react';
import type { ColorName, Group, GroupKind } from '@core/types.ts';
import { useIsDesktop } from '@/data/hooks';
import { remove, restore } from '@/data/store';
import { haptic } from '@/lib/haptics';
import { Button } from '@/ui/Button';
import { InlineInput, PickerInput, Segmented } from '@/ui/Controls';
import { FieldRow, Section } from '@/ui/List';
import { ActionSheet, Sheet, SheetButton } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { ColorPicker } from '../categories/Pickers';
import { PersonAvatar } from '../people/PersonAvatar';
import { PersonMultiPicker } from '../people/PersonPicker';
import { usePersonMap } from '../people/data';
import { archiveGroup, createGroup, deleteGroup, GROUP_KIND_EMOJI, GROUP_KIND_LABEL, groupUsage, setGroupMembers, updateGroup, useMemberMap } from './data';

interface Draft {
  name: string;
  kind: GroupKind;
  emoji: string;
  /** The emoji was typed by hand, so changing the kind does not replace it. */
  emojiTouched: boolean;
  color: ColorName;
  starts_on: string;
  ends_on: string;
  note: string;
  members: string[];
}

const blank = (): Draft => ({ name: '', kind: 'trip', emoji: GROUP_KIND_EMOJI.trip, emojiTouched: false, color: 'teal', starts_on: '', ends_on: '', note: '', members: [] });

export function GroupSheet({
  open,
  onClose,
  group,
  onSaved,
  onDeleted,
}: {
  open: boolean;
  onClose: () => void;
  group?: Group | null;
  onSaved?: (g: Group) => void;
  onDeleted?: () => void;
}) {
  const people = usePersonMap();
  const memberMap = useMemberMap();
  const desktop = useIsDesktop();
  const load = (): Draft =>
    group
      ? { name: group.name, kind: group.kind, emoji: group.emoji ?? '', emojiTouched: true, color: group.color, starts_on: group.starts_on ?? '', ends_on: group.ends_on ?? '', note: group.note ?? '', members: memberMap.get(group.id) ?? [] }
      : blank();
  const [draft, setDraft] = useState<Draft>(load);
  const [seen, setSeen] = useState(open);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  if (open !== seen) {
    setSeen(open);
    if (open) {
      setDraft(load());
      setError(null);
    }
  }
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const editing = !!group;
  const used = group ? groupUsage(group.id) : 0;

  const save = () => {
    const name = draft.name.trim();
    if (!name) return setError('Give the group a name.');
    if (draft.starts_on && draft.ends_on && draft.ends_on < draft.starts_on) return setError('The end date can not be before the start.');
    const input = { name, kind: draft.kind, emoji: draft.emoji.trim() || null, color: draft.color, starts_on: draft.starts_on || null, ends_on: draft.ends_on || null, note: draft.note.trim() || null };
    haptic('success');
    if (group) {
      updateGroup(group.id, input);
      setGroupMembers(group.id, draft.members);
      toast(`Saved ${name}`);
      onSaved?.({ ...group, ...input });
    } else {
      const created = createGroup(input, draft.members);
      toast(`Added ${name}`, { action: { label: 'Undo', run: () => remove('groups', created.id) } });
      onSaved?.(created);
    }
    onClose();
  };

  const toggleArchive = () => {
    if (!group) return;
    onClose();
    archiveGroup(group.id, !group.archived);
    toast(group.archived ? `${group.name} is back` : `Archived ${group.name}. Its history stays.`, { action: { label: 'Undo', run: () => archiveGroup(group.id, group.archived) } });
  };

  const doDelete = () => {
    if (!group) return;
    const stamp = deleteGroup(group.id);
    if (!stamp) return;
    haptic('warning');
    onClose();
    onDeleted?.();
    toast(`Deleted ${group.name}`, { action: { label: 'Undo', run: () => restore('groups', group.id) } });
  };

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        size="large"
        title={editing ? 'Edit group' : 'New group'}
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
          <Segmented<GroupKind>
            label="Kind"
            value={draft.kind}
            onChange={(kind) => set({ kind, emoji: draft.emojiTouched ? draft.emoji : GROUP_KIND_EMOJI[kind] })}
            options={(Object.keys(GROUP_KIND_LABEL) as GroupKind[]).map((k) => ({ value: k, label: GROUP_KIND_LABEL[k] }))}
          />

          <Section>
            <FieldRow label="Name">
              <InlineInput value={draft.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} placeholder={draft.kind === 'trip' ? 'Goa trip' : draft.kind === 'home' ? 'Flat 4B' : 'Name'} autoComplete="off" autoCapitalize="words" enterKeyHint="done" aria-label="Name" autoFocus={!editing && desktop} />
            </FieldRow>
            <FieldRow label="Emoji">
              <InlineInput value={draft.emoji} maxLength={8} onChange={(e) => set({ emoji: e.target.value, emojiTouched: true })} placeholder="Optional" autoComplete="off" aria-label="Emoji" />
            </FieldRow>
            {draft.kind === 'trip' || draft.kind === 'event' ? (
              <>
                <FieldRow label="Starts">
                  <PickerInput type="date" value={draft.starts_on} onChange={(e) => set({ starts_on: e.target.value })} aria-label="Starts" />
                </FieldRow>
                <FieldRow label="Ends">
                  <PickerInput type="date" value={draft.ends_on} min={draft.starts_on || undefined} onChange={(e) => set({ ends_on: e.target.value })} aria-label="Ends" />
                </FieldRow>
              </>
            ) : null}
          </Section>

          <div>
            <p className="eyebrow mb-2 px-4">Who is in it</p>
            <div className="card-flat overflow-hidden">
              <div className="row flex min-h-14 items-center gap-3 px-4">
                <PersonAvatar person={null} size={32} />
                <span className="text-body">You</span>
              </div>
              {draft.members.map((id) => {
                const p = people.get(id);
                if (!p) return null;
                return (
                  <div key={id} className="row flex min-h-14 items-center gap-3 pr-2 pl-4">
                    <PersonAvatar person={p} size={32} />
                    <span className="min-w-0 flex-1 truncate text-body">{p.name}</span>
                    <button type="button" aria-label={`Remove ${p.name}`} onClick={() => set({ members: draft.members.filter((m) => m !== id) })} className="relative grid size-11 place-items-center rounded-full text-ink-3 hover:text-ink">
                      <X size={16} weight="bold" aria-hidden />
                    </button>
                  </div>
                );
              })}
              <button type="button" onClick={() => setPicking(true)} className="row flex min-h-12 w-full items-center gap-2 px-4 text-left text-body font-medium text-tint hover:bg-press/60 active:bg-press">
                <Plus size={16} weight="bold" aria-hidden />
                Add people
              </button>
            </div>
          </div>

          <div>
            <p className="eyebrow mb-2 px-4">Colour</p>
            <div className="card-flat p-2">
              <ColorPicker value={draft.color} onChange={(color) => set({ color })} name="Group colour" />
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

          {group ? (
            <div className="space-y-2 pt-2">
              <Button variant="gray" block icon={group.archived ? <ArrowCounterClockwise size={18} aria-hidden /> : <Archive size={18} aria-hidden />} onClick={toggleArchive}>
                {group.archived ? 'Bring back from archive' : 'Archive group'}
              </Button>
              <p className="px-2 text-center text-footnote text-ink-2">{group.archived ? 'It will show in your lists again.' : 'Hides it from your lists. Its expenses and balances stay.'}</p>
              {used === 0 ? (
                <Button variant="destructive" block icon={<Trash size={18} aria-hidden />} onClick={() => setConfirmDelete(true)}>
                  Delete group
                </Button>
              ) : (
                <p className="px-2 text-center text-footnote text-ink-2">It has {used} {used === 1 ? 'entry' : 'entries'}, so it can be archived but not deleted.</p>
              )}
            </div>
          ) : null}
        </form>
      </Sheet>
      <PersonMultiPicker open={picking} onClose={() => setPicking(false)} value={draft.members} onChange={(members) => set({ members })} title="Who is in it" />
      <ActionSheet
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={group ? `Delete ${group.name}?` : undefined}
        message="It has no expenses. You can undo this right after."
        actions={[{ label: 'Delete group', tone: 'destructive', onSelect: doDelete }]}
      />
    </>
  );
}
