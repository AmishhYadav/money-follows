// /settle/:personId: the settle-up form on its own page (a link from a notification, or from the
// share message). From a person's screen it opens as a sheet instead.

import { useParams, useSearchParams } from 'react-router';
import { useState } from 'react';
import { useBack } from '@/lib/nav';
import { Screen } from '@/ui/Screen';
import { PersonSheet } from './PersonSheet';
import { SettleForm, startFor } from './SettleSheet';
import { useAllPeople, usePersonBalances } from './data';
import { EmptyCard } from './parts';

export function SettleScreen() {
  const { personId = '' } = useParams();
  const [params] = useSearchParams();
  const people = useAllPeople();
  const balances = usePersonBalances();
  const person = people.find((p) => p.id === personId);
  const back = useBack(`/people/${personId}`);
  const [editing, setEditing] = useState(false);

  if (!person) {
    return (
      <Screen title="Settle up" large={false} back="People" backTo="/people">
        <EmptyCard title="Not found">This person is not here any more.</EmptyCard>
      </Screen>
    );
  }
  const start = startFor(balances.get(person.id) ?? 0);
  const asked = Number(params.get('amount'));
  return (
    <Screen title="Settle up" large={false} back={person.name} backTo={`/people/${person.id}`}>
      <div className="mx-auto max-w-[520px] pt-2">
        <SettleForm key={person.id} person={person} start={Number.isInteger(asked) && asked > 0 ? { ...start, amount: asked } : start} onSettled={back} onNeedUpi={() => setEditing(true)} />
      </div>
      <PersonSheet open={editing} onClose={() => setEditing(false)} person={person} />
    </Screen>
  );
}
