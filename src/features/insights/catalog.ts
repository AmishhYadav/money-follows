// The reports Insights offers: the id is the path (`/insights/:report`), the rest is how the list
// describes it. Order is the order on screen.

import type { ColorName } from '@core/types.ts';

export type ReportId =
  | 'categories'
  | 'compare'
  | 'trend'
  | 'cashflow'
  | 'flow'
  | 'networth'
  | 'forecast'
  | 'calendar'
  | 'patterns'
  | 'payees'
  | 'modes'
  | 'subscriptions'
  | 'trips';

export interface ReportInfo {
  id: ReportId;
  title: string;
  blurb: string;
  icon: string;
  color: ColorName;
}

export const REPORTS: Record<ReportId, ReportInfo> = {
  categories: { id: 'categories', title: 'Categories', blurb: 'Where each rupee went, down to the transactions', icon: 'circles-three', color: 'orange' },
  compare: { id: 'compare', title: 'Compared with usual', blurb: 'This month against your last three', icon: 'scales', color: 'indigo' },
  trend: { id: 'trend', title: 'Monthly trend', blurb: 'Six or twelve months, by category', icon: 'chart-line-up', color: 'blue' },
  cashflow: { id: 'cashflow', title: 'Cash flow', blurb: 'Money in, money out and what you kept', icon: 'coins', color: 'green' },
  flow: { id: 'flow', title: 'Money flow', blurb: 'From income to where it went', icon: 'hand-coins', color: 'teal' },
  networth: { id: 'networth', title: 'Net worth', blurb: 'What you have minus what you owe', icon: 'vault', color: 'purple' },
  forecast: { id: 'forecast', title: 'Month-end forecast', blurb: 'Where this month ends at your pace', icon: 'target', color: 'pink' },
  calendar: { id: 'calendar', title: 'Spending calendar', blurb: 'Every day, darker for more', icon: 'notebook', color: 'mint' },
  patterns: { id: 'patterns', title: 'Days and times', blurb: 'Which weekday and hour costs the most', icon: 'sun', color: 'yellow' },
  payees: { id: 'payees', title: 'Top payees', blurb: 'Who got most of your money', icon: 'storefront', color: 'brown' },
  modes: { id: 'modes', title: 'Payment modes', blurb: 'UPI, cash, card and the rest', icon: 'qr-code', color: 'cyan' },
  subscriptions: { id: 'subscriptions', title: 'Subscriptions', blurb: 'What your plans add up to in a year', icon: 'repeat', color: 'red' },
  trips: { id: 'trips', title: 'Trips and groups', blurb: 'What each trip cost you', icon: 'suitcase', color: 'gray' },
};

export const REPORT_GROUPS: Array<{ title: string; ids: ReportId[] }> = [
  { title: 'Where it went', ids: ['compare', 'payees', 'modes'] },
  { title: 'Over time', ids: ['trend', 'cashflow', 'flow', 'networth'] },
  { title: 'Habits', ids: ['calendar', 'patterns', 'trips'] },
  { title: 'Looking ahead', ids: ['forecast', 'subscriptions'] },
];

export const isReportId = (s: string | undefined): s is ReportId => !!s && s in REPORTS;
