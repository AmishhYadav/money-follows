// The app's screens (children of the signed-in shell). App.tsx hands them to the router;
// RouteStack also renders them itself for a screen the router isn't showing (the parent made up
// under a screen opened from a notification), so loaded screen modules are remembered here.
//
// Ownership: this file is edited by the lead only. Feature agents ask for their routes in their
// report (path, screen module, export name) and the lead registers them.

import type { ComponentType, ReactNode } from 'react';
import type { RouteObject } from 'react-router';
import { HomeScreen } from '@/features/home/HomeScreen';
import { NotFound } from './Placeholder';

// Every screen but Home loads on first visit. Route-level `lazy` makes the router wait for the
// chunk while the current screen stays up, instead of the app dropping to a spinner; App.tsx
// preloads them all once the app has settled, so in practice no tap waits.
type Loader = () => Promise<Record<string, unknown>>;
const loaded = new Map<string, Record<string, unknown>>();

// Feature screens are registered here as their waves land, e.g. `activity: () => import('@/features/activity/ActivityScreen')`.
const raw: Record<string, Loader> = {
  activity: () => import('@/features/activity/ActivityScreen'),
  txn: () => import('@/features/activity/TransactionScreen'),
  search: () => import('@/features/activity/SearchScreen'),
  inbox: () => import('@/features/activity/InboxScreen'),
  deleted: () => import('@/features/activity/DeletedScreen'),
  plan: () => import('@/features/plan/PlanScreen'),
  budgetSetup: () => import('@/features/budgets/SetupWizard'),
  budget: () => import('@/features/budgets/BudgetScreen'),
  bills: () => import('@/features/recurring/BillsCalendar'),
  recurring: () => import('@/features/recurring/RecurringScreen'),
  loan: () => import('@/features/loans/LoanScreen'),
  goal: () => import('@/features/goals/GoalScreen'),
  insights: () => import('@/features/insights/InsightsScreen'),
  report: () => import('@/features/insights/ReportScreen'),
  recap: () => import('@/features/insights/RecapScreen'),
  year: () => import('@/features/insights/YearScreen'),
  people: () => import('@/features/people/PeopleScreen'),
  person: () => import('@/features/people/PersonScreen'),
  settle: () => import('@/features/people/SettleScreen'),
  groups: () => import('@/features/groups/GroupsScreen'),
  group: () => import('@/features/groups/GroupScreen'),
  accounts: () => import('@/features/accounts/AccountsScreen'),
  account: () => import('@/features/accounts/AccountScreen'),
  networth: () => import('@/features/accounts/NetWorthScreen'),
  categories: () => import('@/features/categories/CategoriesScreen'),
  category: () => import('@/features/categories/CategoryScreen'),
  modes: () => import('@/features/categories/ModesScreen'),
  settings: () => import('@/features/settings/SettingsScreen'),
  appearance: () => import('@/features/settings/AppearanceSettings'),
  privacy: () => import('@/features/settings/PrivacySettings'),
  notifications: () => import('@/features/settings/NotificationsSettings'),
  currency: () => import('@/features/settings/CurrencySettings'),
  dataSettings: () => import('@/features/settings/DataSettings'),
  claude: () => import('@/features/claude/ClaudeScreen'),
  shortcuts: () => import('@/features/capture/ShortcutsScreen'),
  smsSetup: () => import('@/features/capture/SmsSetup'),
  rules: () => import('@/features/rules/RulesScreen'),
  rule: () => import('@/features/rules/RuleScreen'),
  importWizard: () => import('@/features/dataio/ImportWizard'),
  exportScreen: () => import('@/features/dataio/ExportScreen'),
};

type Key = string;

/** Every lazy screen's loader; each remembers its module once loaded (the router's and preloadScreens' loads alike). */
export const loaders = Object.fromEntries(
  Object.entries(raw).map(([k, load]) => [
    k,
    async (): Promise<Record<string, unknown>> => {
      const m: Record<string, unknown> = await load();
      loaded.set(k, m);
      return m;
    },
  ]),
) as Record<Key, Loader>;

interface ScreenRoute {
  path?: string;
  index?: true;
  element?: ReactNode;
  key?: Key;
  name?: string;
}

export function lazyRoute(key: Key, name: string): ScreenRoute {
  return { key, name };
}

const screens: ScreenRoute[] = [
  { index: true, element: <HomeScreen /> },
  { path: 'activity', ...lazyRoute('activity', 'ActivityScreen') },
  { path: 'txn/:id', ...lazyRoute('txn', 'TransactionScreen') },
  { path: 'search', ...lazyRoute('search', 'SearchScreen') },
  { path: 'inbox', ...lazyRoute('inbox', 'InboxScreen') },
  { path: 'deleted', ...lazyRoute('deleted', 'DeletedScreen') },
  { path: 'plan', ...lazyRoute('plan', 'PlanScreen') },
  { path: 'budgets/setup', ...lazyRoute('budgetSetup', 'SetupWizard') },
  { path: 'budgets/:categoryId', ...lazyRoute('budget', 'BudgetScreen') },
  { path: 'bills', ...lazyRoute('bills', 'BillsCalendar') },
  { path: 'recurring/:id', ...lazyRoute('recurring', 'RecurringScreen') },
  { path: 'loans/:id', ...lazyRoute('loan', 'LoanScreen') },
  { path: 'goals/:id', ...lazyRoute('goal', 'GoalScreen') },
  { path: 'insights', ...lazyRoute('insights', 'InsightsScreen') },
  { path: 'insights/:report', ...lazyRoute('report', 'ReportScreen') },
  { path: 'recap', ...lazyRoute('recap', 'RecapScreen') },
  { path: 'year', ...lazyRoute('year', 'YearScreen') },
  { path: 'people', ...lazyRoute('people', 'PeopleScreen') },
  { path: 'people/:id', ...lazyRoute('person', 'PersonScreen') },
  { path: 'settle/:personId', ...lazyRoute('settle', 'SettleScreen') },
  { path: 'groups', ...lazyRoute('groups', 'GroupsScreen') },
  { path: 'groups/:id', ...lazyRoute('group', 'GroupScreen') },
  { path: 'accounts', ...lazyRoute('accounts', 'AccountsScreen') },
  { path: 'accounts/:id', ...lazyRoute('account', 'AccountScreen') },
  { path: 'networth', ...lazyRoute('networth', 'NetWorthScreen') },
  { path: 'settings/categories', ...lazyRoute('categories', 'CategoriesScreen') },
  { path: 'settings/categories/:id', ...lazyRoute('category', 'CategoryScreen') },
  { path: 'settings/modes', ...lazyRoute('modes', 'ModesScreen') },
  { path: 'settings/appearance', ...lazyRoute('appearance', 'AppearanceSettings') },
  { path: 'settings/privacy', ...lazyRoute('privacy', 'PrivacySettings') },
  { path: 'settings/notifications', ...lazyRoute('notifications', 'NotificationsSettings') },
  { path: 'settings/currency', ...lazyRoute('currency', 'CurrencySettings') },
  { path: 'settings/data', ...lazyRoute('dataSettings', 'DataSettings') },
  { path: 'settings/claude', ...lazyRoute('claude', 'ClaudeScreen') },
  { path: 'settings/shortcuts', ...lazyRoute('shortcuts', 'ShortcutsScreen') },
  { path: 'settings/sms', ...lazyRoute('smsSetup', 'SmsSetup') },
  { path: 'settings/rules/:id', ...lazyRoute('rule', 'RuleScreen') },
  { path: 'settings/rules', ...lazyRoute('rules', 'RulesScreen') },
  { path: 'settings/import', ...lazyRoute('importWizard', 'ImportWizard') },
  { path: 'settings/export', ...lazyRoute('exportScreen', 'ExportScreen') },
  { path: 'settings', ...lazyRoute('settings', 'SettingsScreen') },
  { path: '*', element: <NotFound /> },
];

/** The router's child routes. */
export const appRoutes: RouteObject[] = screens.map(({ path, index, element, key, name }) => {
  const base = index ? { index: true as const } : { path };
  if (element) return { ...base, element };
  return { ...base, lazy: async () => ({ Component: (await loaders[key!]())[name!] as ComponentType }) };
});

/**
 * The same routes with elements only, for `useRoutes`: a lazy screen whose module hasn't loaded
 * yet has no element (RouteStack then shows nothing there rather than waiting).
 */
export function syncRoutes(): RouteObject[] {
  return screens.map(({ path, index, element, key, name }) => {
    const base = index ? { index: true as const } : { path };
    if (element) return { ...base, element };
    const mod = loaded.get(key!);
    const Component = mod?.[name!] as ComponentType | undefined;
    return { ...base, element: Component ? <Component /> : null };
  });
}
