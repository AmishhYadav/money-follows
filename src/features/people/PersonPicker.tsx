// Choose people. `PersonPicker` picks one (or the owner, for "paid by"); `PersonMultiPicker` picks
// several (who shares a bill). Both can add someone by name on the spot. Other areas import these
// (Quick Add's payee search, lend and borrow).

import { useMemo, useState } from 'react';
import { Check, Plus } from '@phosphor-icons/react';
import { matchPeople } from '@core/people.ts';
import { ME } from '@core/splits.ts';
import type { Person } from '@core/types.ts';
import { usePeople } from '@/data/hooks';
import { haptic } from '@/lib/haptics';
import { Sheet, SheetButton } from '@/ui/Sheet';
import { quickCreatePerson } from './data';
import { PersonAvatar } from './PersonAvatar';

export { PersonAvatar } from './PersonAvatar';
export { ME };

/** Rows of people with an optional search box and an "add by name" field. */
function PeopleChoices({
  chosen,
  onToggle,
  exclude,
  owner,
  multi,
}: {
  chosen: string[];
  onToggle: (id: string) => void;
  exclude?: string[];
  /** Offer "You" as the first choice. */
  owner?: boolean;
  multi?: boolean;
}) {
  const people = usePeople();
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const options = useMemo(() => matchPeople(people.filter((p) => !exclude?.includes(p.id)), query), [people, exclude, query]);
  const role = multi ? 'checkbox' : 'radio';

  const add = () => {
    const n = name.trim();
    if (!n) return;
    const created = quickCreatePerson(n);
    haptic('success');
    setName('');
    setAdding(false);
    setQuery('');
    onToggle(created.id);
  };

  const row = (id: string, label: string, person: Person | null, subtitle?: string) => {
    const on = chosen.includes(id);
    return (
      <button
        key={id}
        type="button"
        role={role}
        aria-checked={on}
        onClick={() => {
          haptic();
          onToggle(id);
        }}
        className="row flex min-h-[56px] w-full items-center gap-3 pr-4 pl-4 text-left transition-colors duration-150 hover:bg-press/60 active:bg-press"
      >
        <PersonAvatar person={person} size={36} />
        <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-2.5 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body">{label}</span>
            {subtitle ? <span className="block truncate text-footnote text-ink-2">{subtitle}</span> : null}
          </span>
          <span className={`grid size-6 shrink-0 place-items-center rounded-full ${on ? 'bg-tint-fill text-on-tint' : multi ? 'shadow-[inset_0_0_0_1.5px_var(--color-line-strong)]' : ''}`}>
            {on ? <Check size={14} weight="bold" aria-hidden /> : null}
          </span>
        </span>
      </button>
    );
  };

  return (
    <div className="space-y-3">
      {people.length > 6 ? (
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search people"
          aria-label="Search people"
          autoComplete="off"
          enterKeyHint="search"
          className="h-11 w-full rounded-[14px] bg-surface-2 px-4 text-[max(16px,1rem)] outline-none placeholder:text-ink-3 focus:ring-2 focus:ring-tint/40"
        />
      ) : null}
      <div className="card-flat overflow-hidden" role={multi ? 'group' : 'radiogroup'} aria-label="People">
        {owner && !query ? row(ME, 'You', null) : null}
        {options.map((p) => row(p.id, p.name, p, p.upi_id ?? undefined))}
        {adding ? (
          <form
            className="row flex min-h-[56px] items-center gap-2 pr-3 pl-4"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Name"
              aria-label="New person's name"
              maxLength={60}
              autoComplete="off"
              enterKeyHint="done"
              className="h-11 min-w-0 flex-1 bg-transparent text-[max(16px,1rem)] outline-none placeholder:text-ink-3"
            />
            <button type="submit" disabled={!name.trim()} className="pressable h-9 rounded-full bg-tint-fill px-4 text-subhead font-medium text-on-tint disabled:opacity-40">
              Add
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => {
              setName(query.trim());
              setAdding(true);
            }}
            className="row flex min-h-[56px] w-full items-center gap-3 px-4 text-left text-tint hover:bg-press/60 active:bg-press"
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-tint-soft" aria-hidden>
              <Plus size={18} weight="bold" />
            </span>
            <span className="text-body font-medium">{query.trim() ? `Add “${query.trim()}”` : 'Add someone new'}</span>
          </button>
        )}
      </div>
      {people.length === 0 && !adding ? <p className="px-2 text-center text-footnote text-ink-2">Add the people you split with. They don't need the app.</p> : null}
    </div>
  );
}

/** Pick one person, or the owner (`ME`) when `owner` is set. Closes on choosing. */
export function PersonPicker({
  open,
  onClose,
  value,
  onChange,
  title = 'Choose a person',
  exclude,
  owner,
}: {
  open: boolean;
  onClose: () => void;
  value: string | null;
  onChange: (id: string) => void;
  title?: string;
  exclude?: string[];
  owner?: boolean;
}) {
  return (
    <Sheet open={open} onClose={onClose} title={title} trailing={<SheetButton onClick={onClose}>Done</SheetButton>}>
      <div className="px-4 pb-2">
        <PeopleChoices
          chosen={value ? [value] : []}
          exclude={exclude}
          owner={owner}
          onToggle={(id) => {
            onChange(id);
            onClose();
          }}
        />
      </div>
    </Sheet>
  );
}

/** Pick several people; the sheet stays open until Done. */
export function PersonMultiPicker({
  open,
  onClose,
  value,
  onChange,
  title = 'Choose people',
  exclude,
}: {
  open: boolean;
  onClose: () => void;
  value: string[];
  onChange: (ids: string[]) => void;
  title?: string;
  exclude?: string[];
}) {
  return (
    <Sheet open={open} onClose={onClose} title={title} trailing={<SheetButton strong onClick={onClose}>Done</SheetButton>}>
      <div className="px-4 pb-2">
        <PeopleChoices multi chosen={value} exclude={exclude} onToggle={(id) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id])} />
      </div>
    </Sheet>
  );
}
