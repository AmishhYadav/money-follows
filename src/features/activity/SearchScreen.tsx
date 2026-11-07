// /search: the same instant search as Activity, on its own screen (the keyboard opens at once).
// Other screens link here with a query, e.g. /search?q=cat:food%20date:2026-11 from a chart.

import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Screen } from '@/ui/Screen';
import { BulkBar } from './BulkBar';
import { ActivityFeed, useSelection } from './ActivityFeed';

export function SearchScreen() {
  const [params] = useSearchParams();
  const [query, setQuery] = useState(params.get('q') ?? '');
  const selection = useSelection();
  return (
    <Screen
      title="Search"
      large={false}
      back
      backTo="/activity"
      trailing={
        <button type="button" onClick={() => (selection.active ? selection.clear() : selection.start())} className="pressable h-11 rounded-full px-3 text-body font-medium text-tint">
          {selection.active ? 'Done' : 'Select'}
        </button>
      }
    >
      <ActivityFeed query={query} onQuery={setQuery} autoFocus={!params.get('q')} selection={selection} />
      {selection.active ? <BulkBar ids={selection.ids} onDone={selection.clear} /> : null}
    </Screen>
  );
}
