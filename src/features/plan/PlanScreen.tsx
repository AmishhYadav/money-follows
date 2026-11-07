// Plan: budgets, bills and subscriptions, goals and loans behind one segmented control. Each
// segment is a panel registered in panels.ts; a segment without a panel is hidden, and with only
// one panel the control disappears. `?tab=bills` (from Home) opens that segment.

import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Screen } from '@/ui/Screen';
import { Segmented } from '@/ui/Controls';
import { PLAN_TABS, planPanels, type PlanPanelKey } from './panels';

export function PlanScreen() {
  const [params] = useSearchParams();
  const tabs = PLAN_TABS.filter((t) => planPanels[t.key]);
  const wanted = params.get('tab') as PlanPanelKey | null;
  const [tab, setTab] = useState<PlanPanelKey>(wanted ?? 'budgets');
  // A link from another screen (Home's "Bills") sets the tab while this screen stays mounted.
  useEffect(() => {
    if (wanted) setTab(wanted);
  }, [wanted]);

  const current = tabs.find((t) => t.key === tab) ?? tabs[0];
  const Panel = current ? planPanels[current.key] : undefined;

  return (
    <Screen
      title="Plan"
      ambient
      toolbar={
        tabs.length > 1 ? (
          <Segmented label="Plan section" value={current.key} onChange={setTab} options={tabs.map((t) => ({ value: t.key, label: <span title={t.full}>{t.label}</span> }))} />
        ) : undefined
      }
    >
      <div key={current?.key} className="fade-in">
        {Panel ? <Panel /> : null}
      </div>
    </Screen>
  );
}
