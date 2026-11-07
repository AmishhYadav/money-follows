// Home's provider slots. Home (agent C) owns the layout and a plain fallback for every section;
// a provider component placed here replaces that fallback. Providers take no props, read their own
// hooks and render null when they have nothing to show. The lead fills the entries.
//
//   accounts  B   accounts strip with net worth        owed   D   "You're owed · you owe"
//   bills     E   the next 7 days of bills             goals  E   goal jars
//   insight   F   one insight sentence                 inbox  A   review-inbox row
//
// Recent activity is not a slot: Home renders the shared transaction row itself.

import type { ComponentType } from 'react';
import { AccountsStrip } from '@/features/accounts/AccountsStrip';
import { InboxRow } from '@/features/activity/InboxRow';
import { GoalsStrip } from '@/features/goals/GoalsStrip';
import { InsightLine } from '@/features/insights/InsightLine';
import { OwedCard } from '@/features/people/OwedSlot';
import { UpcomingBills } from '@/features/recurring/UpcomingBills';

export type HomeSlotKey = 'accounts' | 'owed' | 'bills' | 'goals' | 'insight' | 'inbox';

export const homeSlots: Partial<Record<HomeSlotKey, ComponentType>> = {
  accounts: AccountsStrip,
  owed: OwedCard,
  bills: UpcomingBills,
  goals: GoalsStrip,
  insight: InsightLine,
  inbox: InboxRow,
};
