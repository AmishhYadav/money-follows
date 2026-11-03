// First-run data: the default categories and payment modes, the accounts chosen in Setup, and an
// optional overall budget. Safe to run again after "Delete all data": anything that already
// exists (by system key) is left alone.

import { DEFAULT_CATEGORIES, DEFAULT_MODES, type AccountPreset } from '@core/defaults.ts';
import type { Account, Budget, Category, PaymentMode } from '@core/types.ts';
import { putAll, rowBase, useDB, type TableRow } from '@/data/store';

export interface SetupAccount {
  preset: AccountPreset;
  name: string;
  /** Signed minor units: what's there now (negative for a card balance owed). */
  opening: number;
}

type Entry = Parameters<typeof putAll>[0][number];

export function seedFirstRun(opts: { currency: string; today: string; accounts: SetupAccount[]; budget: number | null }) {
  const rows = useDB.getState().rows;
  const entries: Entry[] = [];
  const add = <K extends keyof TableRow>(table: K, row: TableRow[K]) => entries.push([table, row] as unknown as Entry);

  // Payment modes, keyed so accounts can point at their default.
  const modeIds = new Map<string, string>();
  for (const m of Object.values(rows.payment_modes)) if (!m.deleted_at) modeIds.set(m.key, m.id);
  DEFAULT_MODES.forEach((m, i) => {
    if (modeIds.has(m.key)) return;
    const row: PaymentMode = { ...rowBase(), key: m.key, name: m.name, icon: m.icon, archived: false, position: i };
    modeIds.set(m.key, row.id);
    add('payment_modes', row);
  });

  // Categories with their children.
  const haveKeys = new Set(Object.values(rows.categories).filter((c) => !c.deleted_at && c.system_key).map((c) => c.system_key));
  DEFAULT_CATEGORIES.forEach((c, i) => {
    if (haveKeys.has(c.key)) return;
    const parent: Category = {
      ...rowBase(),
      parent_id: null,
      name: c.name,
      kind: c.kind,
      icon: c.icon,
      color: c.color,
      budget_type: c.budget_type,
      system_key: c.key,
      archived: false,
      position: i,
    };
    add('categories', parent);
    c.children?.forEach((k, j) => {
      add('categories', { ...rowBase(), parent_id: parent.id, name: k.name, kind: c.kind, icon: k.icon, color: c.color, budget_type: c.budget_type, system_key: k.key, archived: false, position: j } satisfies Category);
    });
  });

  // Accounts.
  const existing = Object.values(rows.accounts).filter((a) => !a.deleted_at).length;
  opts.accounts.forEach((a, i) => {
    const row: Account = {
      ...rowBase(),
      name: a.name.trim() || a.preset.name,
      type: a.preset.type,
      currency: opts.currency,
      opening_balance: a.opening,
      opening_date: opts.today,
      credit_limit: null,
      statement_day: null,
      due_day: null,
      institution: null,
      last4: null,
      color: a.preset.color,
      icon: a.preset.icon,
      default_mode_id: modeIds.get(a.preset.mode) ?? null,
      include_in_net_worth: true,
      archived: false,
      position: existing + i,
      note: null,
    };
    add('accounts', row);
  });

  if (opts.budget && opts.budget > 0) {
    const hasOverall = Object.values(rows.budgets).some((b) => !b.deleted_at && b.category_id === null);
    if (!hasOverall) add('budgets', { ...rowBase(), category_id: null, amount: opts.budget, rollover: false, starts_on: opts.today } satisfies Budget);
  }

  putAll(entries);
}

