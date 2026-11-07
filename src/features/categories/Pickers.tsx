// Colour and icon pickers shared by accounts, categories and modes. Every colour carries its name,
// so the choice never depends on seeing the swatch.

import { Check } from '@phosphor-icons/react';
import { COLORS, type ColorName } from '@core/types.ts';
import { haptic } from '@/lib/haptics';
import { Glyph } from '@/ui/icons';
import { ICON_GROUPS } from '@/ui/icons';

const label = (c: ColorName) => c[0].toUpperCase() + c.slice(1);

/** All 13 palette colours as swatches with their names. */
export function ColorPicker({ value, onChange, name = 'Colour' }: { value: ColorName; onChange: (c: ColorName) => void; name?: string }) {
  return (
    <div role="radiogroup" aria-label={name} className="grid grid-cols-4 gap-x-1 gap-y-2 sm:grid-cols-5">
      {COLORS.map((c) => {
        const on = c === value;
        return (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={on}
            data-c={c}
            onClick={() => {
              if (!on) {
                haptic();
                onChange(c);
              }
            }}
            className="pressable flex min-h-[64px] flex-col items-center justify-start gap-1 rounded-[14px] px-1 py-1.5 hover:bg-press/60"
          >
            <span
              className={`grid size-9 place-items-center rounded-full bg-[var(--c)] text-[var(--c-on)] ${on ? 'shadow-[0_0_0_2px_var(--color-surface),0_0_0_4px_var(--c)]' : ''}`}
              aria-hidden
            >
              {on ? <Check size={18} weight="bold" /> : null}
            </span>
            <span className={`text-caption ${on ? 'font-semibold text-ink' : 'text-ink-2'}`}>{label(c)}</span>
          </button>
        );
      })}
    </div>
  );
}

/** The icon library in groups. The chosen icon wears the colour; the rest stay quiet. */
export function IconPicker({ value, color, onChange }: { value: string; color: ColorName; onChange: (icon: string) => void }) {
  return (
    <div className="space-y-4" role="radiogroup" aria-label="Icon" data-c={color}>
      {ICON_GROUPS.map((g) => (
        <div key={g.label}>
          <p className="eyebrow mb-1.5 px-1">{g.label}</p>
          <div className="grid grid-cols-6 gap-1">
            {g.icons.map((name) => {
              const on = name === value;
              return (
                <button
                  key={name}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={name.replace(/-/g, ' ')}
                  title={name.replace(/-/g, ' ')}
                  onClick={() => {
                    if (!on) {
                      haptic();
                      onChange(name);
                    }
                  }}
                  className={`pressable grid h-11 place-items-center rounded-[12px] ${on ? 'bg-[var(--c)] text-[var(--c-on)]' : 'bg-surface-2 text-ink hover:bg-press'}`}
                >
                  <Glyph name={name} size={22} weight={on ? 'fill' : 'regular'} />
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
