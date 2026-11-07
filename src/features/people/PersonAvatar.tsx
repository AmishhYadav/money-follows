// A person as a round plate: their emoji, or their initials, on a soft tint of their colour.
// `person={null}` is the owner. `done` draws a check on it (a balance just settled).

import { User } from '@phosphor-icons/react';
import type { ColorName } from '@core/types.ts';
import { DrawCheck } from '@/ui/Motion';

export interface AvatarPerson {
  name: string;
  color: ColorName;
  emoji: string | null;
}

/** "Rahul Kumar" → "RK", "asha" → "A". */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  const first = [...words[0]][0] ?? '?';
  const last = words.length > 1 ? ([...words[words.length - 1]][0] ?? '') : '';
  return (first + last).toUpperCase();
}

export function PersonAvatar({ person, size = 36, done = false, className = '' }: { person: AvatarPerson | null; size?: number; done?: boolean; className?: string }) {
  return (
    <span className={`relative inline-grid shrink-0 ${className}`} style={{ width: size, height: size }} aria-hidden>
      {person ? (
        <span data-c={person.color} className="cat-plate-soft rounded-full font-semibold" style={{ width: size, height: size, fontSize: Math.round(size * (person.emoji ? 0.5 : 0.38)), lineHeight: 1 }}>
          {person.emoji || initialsOf(person.name)}
        </span>
      ) : (
        <span className="grid place-items-center rounded-full bg-tint-soft text-tint" style={{ width: size, height: size }}>
          <User size={Math.round(size * 0.52)} weight="fill" />
        </span>
      )}
      {done ? (
        <span
          className="m-pop-in absolute -right-0.5 -bottom-0.5 grid place-items-center rounded-full bg-good-fill text-white shadow-[0_0_0_2px_var(--color-surface)]"
          style={{ width: Math.max(16, Math.round(size * 0.42)), height: Math.max(16, Math.round(size * 0.42)) }}
        >
          <DrawCheck className="size-[70%]" strokeWidth={3} />
        </span>
      ) : null}
    </span>
  );
}
