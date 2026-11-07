// All groups and trips. People shows the latest few; this is the full list, with archived ones
// folded away underneath.

import { useState } from 'react';
import { CaretRight, Plus } from '@phosphor-icons/react';
import { useGo } from '@/lib/nav';
import { Button, IconButton } from '@/ui/Button';
import { Collapse } from '@/ui/Motion';
import { Section } from '@/ui/List';
import { Screen } from '@/ui/Screen';
import { EmptyCard } from '../people/parts';
import { GroupRow } from './GroupRow';
import { GroupSheet } from './GroupSheet';
import { useGroups, useMemberMap } from './data';

export function GroupsScreen() {
  const go = useGo();
  const all = useGroups({ archived: true });
  const members = useMemberMap();
  const [adding, setAdding] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const live = all.filter((g) => !g.archived);
  const archived = all.filter((g) => g.archived);

  return (
    <Screen
      title="Groups"
      large={false}
      back="People"
      backTo="/people"
      trailing={
        <IconButton label="New group" onClick={() => setAdding(true)}>
          <Plus size={22} weight="bold" />
        </IconButton>
      }
    >
      {all.length === 0 ? (
        <EmptyCard
          title="No groups yet"
          action={
            <Button onClick={() => setAdding(true)} icon={<Plus size={18} weight="bold" aria-hidden />}>
              New group or trip
            </Button>
          }
        >
          A trip, a flat or an event: add the people, log what you spend, and settle up with the fewest payments.
        </EmptyCard>
      ) : (
        <div>
          {live.length ? (
            <Section>
              {live.map((g) => (
                <GroupRow key={g.id} group={g} members={members.get(g.id)?.length ?? 0} />
              ))}
            </Section>
          ) : null}
          {archived.length ? (
            <div className="mt-4">
              <button type="button" aria-expanded={showArchived} onClick={() => setShowArchived((v) => !v)} className="flex h-11 items-center gap-1 px-4 text-subhead font-medium text-ink-2">
                Archived ({archived.length})
                <CaretRight size={13} weight="bold" className={`transition-transform duration-200 ${showArchived ? 'rotate-90' : ''}`} aria-hidden />
              </button>
              <Collapse show={showArchived}>
                <Section>
                  {archived.map((g) => (
                    <GroupRow key={g.id} group={g} members={members.get(g.id)?.length ?? 0} />
                  ))}
                </Section>
              </Collapse>
            </div>
          ) : null}
        </div>
      )}
      <GroupSheet open={adding} onClose={() => setAdding(false)} onSaved={(g) => go(`/groups/${g.id}`)} />
    </Screen>
  );
}
