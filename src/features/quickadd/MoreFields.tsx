// The fields under "More" that belong to Quick Add itself: tags and receipt photos.
// (Status and exclude are plain rows in the sheet; split, repeat and goal come from slots.)

import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Plus, X } from '@phosphor-icons/react';
import { useTable } from '@/data/hooks';
import { haptic } from '@/lib/haptics';

const clean = (t: string) => t.trim().replace(/^#+/, '').replace(/\s+/g, '-').slice(0, 30);

/** Tags as chips with an input; Return, comma or a space adds one. Suggests the tags used most. */
export function TagsField({ value, onChange }: { value: string[]; onChange: (tags: string[]) => void }) {
  const [text, setText] = useState('');
  const txns = useTable('transactions');
  const common = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of Object.values(txns)) if (!t.deleted_at) for (const g of t.tags) counts.set(g, (counts.get(g) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([g]) => g);
  }, [txns]);
  const lower = value.map((t) => t.toLowerCase());
  const add = (raw: string) => {
    const t = clean(raw);
    if (t && !lower.includes(t.toLowerCase())) onChange([...value, t]);
    setText('');
  };
  const suggestions = common.filter((g) => !lower.includes(g.toLowerCase()) && (!text || g.toLowerCase().includes(text.toLowerCase().replace(/^#/, '')))).slice(0, 6);
  return (
    <div className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        {value.map((t) => (
          <span key={t} className="m-pop-in flex h-8 items-center gap-1 rounded-full bg-tint-soft pr-1 pl-3 text-subhead font-medium text-tint">
            #{t}
            <button
              type="button"
              aria-label={`Remove tag ${t}`}
              onClick={() => {
                haptic();
                onChange(value.filter((x) => x !== t));
              }}
              className="relative grid size-6 place-items-center rounded-full before:absolute before:-inset-2.5"
            >
              <X size={12} weight="bold" aria-hidden />
            </button>
          </span>
        ))}
        <input
          value={text}
          onChange={(e) => {
            const v = e.target.value;
            if (/[,\s]$/.test(v) && clean(v)) add(v);
            else setText(v);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && text.trim()) {
              e.preventDefault();
              e.stopPropagation();
              add(text);
            } else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={() => text.trim() && add(text)}
          placeholder={value.length ? 'Add another' : 'Tags, like trip or rent'}
          aria-label="Add a tag"
          enterKeyHint="done"
          autoCapitalize="none"
          autoCorrect="off"
          className="h-9 min-w-[8ch] flex-1 bg-transparent text-body outline-none placeholder:text-ink-3"
        />
      </div>
      {suggestions.length ? (
        <div className="no-scrollbar mt-2 flex gap-2 overflow-x-auto" aria-label="Tags you use">
          {suggestions.map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => {
                haptic();
                add(g);
              }}
              className="relative flex h-8 shrink-0 items-center gap-1 rounded-full bg-surface px-3 text-subhead text-ink-2 before:absolute before:inset-x-0 before:-inset-y-1.5"
            >
              <Plus size={11} weight="bold" aria-hidden />#{g}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export interface PendingReceipt {
  id: string;
  file: File;
  url: string;
}

/** Choose or take receipt photos; they upload after Save (compressed to 300 KB). */
export function ReceiptsField({ value, onChange }: { value: PendingReceipt[]; onChange: (r: PendingReceipt[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(value);
  latest.current = value;
  useEffect(() => () => latest.current.forEach((r) => URL.revokeObjectURL(r.url)), []);
  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-3">
      {value.map((r, i) => (
        <span key={r.id} className="m-pop-in relative">
          <img src={r.url} alt={`Receipt ${i + 1}`} className="size-14 rounded-[12px] object-cover shadow-[0_0_0_0.5px_var(--color-edge)]" />
          <button
            type="button"
            aria-label={`Remove receipt ${i + 1}`}
            onClick={() => {
              haptic();
              URL.revokeObjectURL(r.url);
              onChange(value.filter((x) => x.id !== r.id));
            }}
            className="absolute -top-1.5 -right-1.5 grid size-6 place-items-center rounded-full bg-toast text-on-toast before:absolute before:-inset-2.5"
          >
            <X size={12} weight="bold" aria-hidden />
          </button>
        </span>
      ))}
      <button
        type="button"
        onClick={() => input.current?.click()}
        className="flex h-14 items-center gap-2 rounded-[12px] bg-surface px-4 text-subhead font-medium text-tint"
      >
        <Camera size={20} weight="bold" aria-hidden />
        {value.length ? 'Add another' : 'Add a receipt'}
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (!files.length) return;
          haptic();
          onChange([...value, ...files.map((file) => ({ id: crypto.randomUUID(), file, url: URL.createObjectURL(file) }))]);
        }}
      />
    </div>
  );
}
