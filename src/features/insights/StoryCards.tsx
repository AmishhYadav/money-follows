// The cards of the monthly recap and the year in review: a row you swipe through (a plain scroll
// container, so it works with a trackpad, keys and VoiceOver too), one dot per card, and a Share
// button on each that turns the card into a PNG. A card's chart draws the first time it is seen.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Export } from '@phosphor-icons/react';
import { toast } from '@/ui/Toast';
import { IconButton } from '@/ui/Button';
import { shareCard, type ShareCard } from './share';

export interface Story {
  id: string;
  title: string;
  /** The same card as an image. */
  card: ShareCard;
  /** `seen` turns true once the card has been in view, so a chart can draw in then. */
  render: (seen: boolean) => ReactNode;
}

export function StoryCards({ stories, label }: { stories: Story[]; label: string }) {
  const scroller = useRef<HTMLDivElement>(null);
  const items = useRef<Array<HTMLElement | null>>([]);
  const [index, setIndex] = useState(0);
  const [seen, setSeen] = useState<Set<number>>(() => new Set([0]));
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const i = items.current.indexOf(e.target as HTMLElement);
          if (i < 0) continue;
          setSeen((s) => (s.has(i) ? s : new Set(s).add(i)));
          if (e.intersectionRatio > 0.6) setIndex(i);
        }
      },
      { root, threshold: [0.25, 0.6] },
    );
    for (const el of items.current) if (el) io.observe(el);
    return () => io.disconnect();
  }, [stories.length]);

  const goTo = (i: number) => items.current[i]?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', inline: 'center', block: 'nearest' });

  const share = async (s: Story) => {
    setBusy(s.id);
    try {
      const result = await shareCard(s.card);
      if (result === 'saved') toast('Saved the image.', { tone: 'info' });
    } catch {
      toast("Couldn't make the image.", { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <div
        ref={scroller}
        role="region"
        aria-label={label}
        tabIndex={0}
        className="no-scrollbar -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth px-4 pb-1 motion-reduce:scroll-auto"
        style={{ scrollPaddingInline: 16 }}
      >
        {stories.map((s, i) => (
          <section
            key={s.id}
            ref={(el) => {
              items.current[i] = el;
            }}
            aria-roledescription="card"
            aria-label={`${s.title}, ${i + 1} of ${stories.length}`}
            className="hero flex min-h-[24rem] w-[min(calc(100%-1.5rem),26rem)] shrink-0 snap-center flex-col p-5"
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="type-display text-title2">{s.title}</h2>
              <IconButton label={`Share ${s.title}`} tone="filled" className="-mr-1.5 -mt-1" disabled={busy === s.id} onClick={() => share(s)}>
                <Export size={20} aria-hidden />
              </IconButton>
            </div>
            <div className="flex flex-1 flex-col">{s.render(seen.has(i))}</div>
          </section>
        ))}
      </div>
      {stories.length > 1 ? (
        <nav aria-label="Cards" className="mt-3 flex justify-center">
          {stories.map((s, i) => (
            <button
              key={s.id}
              type="button"
              aria-label={`Show ${s.title}`}
              aria-current={i === index}
              onClick={() => goTo(i)}
              className="grid size-9 place-items-center"
            >
              <span className={`block size-2 rounded-full bg-ink transition-[opacity,transform] duration-300 ${i === index ? 'scale-125 opacity-100' : 'opacity-25'}`} />
            </button>
          ))}
        </nav>
      ) : null}
    </div>
  );
}
