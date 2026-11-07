// Payment modes: how money moves (UPI, cash, cards). Rename, reorder, archive, add your own, and
// choose the mode each account starts with in Quick Add.

import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { CaretRight, Plus } from '@phosphor-icons/react';
import { plural } from '@core/format.ts';
import type { PaymentMode } from '@core/types.ts';
import { useAccounts, useTable } from '@/data/hooks';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { Collapse } from '@/ui/Motion';
import { FieldRow, Row, Section } from '@/ui/List';
import { Screen } from '@/ui/Screen';
import { NativeSelect } from '../accounts/Form';
import { PlateRow } from '../accounts/PlateRow';
import { ModeSheet } from './ModeSheet';
import { ReorderList } from './ReorderList';
import { reorderModes, setAccountDefaultMode } from './data';

export function ModesScreen() {
  const modeRows = useTable('payment_modes');
  const txnRows = useTable('transactions');
  const accounts = useAccounts();
  const [editing, setEditing] = useState<PaymentMode | null>(null);
  const [adding, setAdding] = useState(false);
  const [reorder, setReorder] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const { live, archived } = useMemo(() => {
    const all = Object.values(modeRows).filter((m) => !m.deleted_at).sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
    return { live: all.filter((m) => !m.archived), archived: all.filter((m) => m.archived) };
  }, [modeRows]);

  const used = useMemo(() => {
    const out = new Map<string, number>();
    for (const t of Object.values(txnRows)) if (!t.deleted_at && t.mode_id) out.set(t.mode_id, (out.get(t.mode_id) ?? 0) + 1);
    return out;
  }, [txnRows]);

  const subtitle = (m: PaymentMode) => {
    const n = used.get(m.id) ?? 0;
    const defaults = accounts.filter((a) => a.default_mode_id === m.id).map((a) => a.name);
    const bits: string[] = [];
    if (n) bits.push(plural(n, 'transaction'));
    if (defaults.length) bits.push(`Starts ${defaults.slice(0, 2).join(', ')}${defaults.length > 2 ? ` +${defaults.length - 2}` : ''}`);
    return bits.join(' · ') || (m.key === 'custom' ? 'Custom' : undefined);
  };

  const row = (m: PaymentMode, handle?: ReactNode) => (
    <PlateRow
      icon={m.icon}
      color="gray"
      soft
      title={m.name}
      subtitle={subtitle(m)}
      dim={m.archived}
      leading={handle}
      onClick={reorder ? undefined : () => setEditing(m)}
      chevron={!reorder}
    />
  );

  return (
    <Screen
      title="Payment modes"
      large={false}
      back
      backTo="/settings"
      trailing={
        live.length > 1 ? (
          <button type="button" onClick={() => setReorder((r) => !r)} className="h-11 rounded-full px-3 text-body font-medium text-tint hover:opacity-70">
            {reorder ? 'Done' : 'Reorder'}
          </button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-6">
        <Section title="Modes" footer={reorder ? 'Drag a handle, or focus it and press the up or down arrow.' : 'Quick Add shows these in this order.'}>
          {reorder ? (
            <ReorderList items={live} nameOf={(m) => m.name} onReorder={reorderModes} renderItem={(m, handle) => row(m, handle)} />
          ) : (
            live.map((m) => <Fragment key={m.id}>{row(m)}</Fragment>)
          )}
          {!reorder ? <Row title="Add payment mode" tone="tint" icon={<Plus size={16} weight="bold" aria-hidden />} onClick={() => setAdding(true)} /> : null}
        </Section>

        {accounts.length ? (
          <Section title="Account defaults" footer="When you pick an account in Quick Add, this is the mode it starts with.">
            {accounts.map((a) => (
              <FieldRow
                key={a.id}
                label={
                  <span className="flex items-center gap-2.5">
                    <CategoryIcon icon={a.icon} color={a.color} size="xs" />
                    <span className="max-w-[9rem] truncate">{a.name}</span>
                  </span>
                }
              >
                <NativeSelect aria-label={`Default mode for ${a.name}`} value={a.default_mode_id ?? ''} onChange={(e) => setAccountDefaultMode(a.id, e.target.value || null)}>
                  <option value="">None</option>
                  {live.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                  {archived.some((m) => m.id === a.default_mode_id) ? <option value={a.default_mode_id!}>{archived.find((m) => m.id === a.default_mode_id)?.name} (archived)</option> : null}
                </NativeSelect>
              </FieldRow>
            ))}
          </Section>
        ) : null}

        {archived.length ? (
          <div>
            <button type="button" aria-expanded={showArchived} onClick={() => setShowArchived((v) => !v)} className="flex h-11 items-center gap-1 px-4 text-subhead font-medium text-ink-2">
              Archived ({archived.length})
              <CaretRight size={13} weight="bold" className={`transition-transform duration-200 ${showArchived ? 'rotate-90' : ''}`} aria-hidden />
            </button>
            <Collapse show={showArchived}>
              <Section>
                {archived.map((m) => (
                  <Fragment key={m.id}>{row(m)}</Fragment>
                ))}
              </Section>
            </Collapse>
          </div>
        ) : null}
      </div>
      <ModeSheet open={adding} onClose={() => setAdding(false)} />
      <ModeSheet open={editing !== null} onClose={() => setEditing(null)} mode={editing} />
    </Screen>
  );
}
