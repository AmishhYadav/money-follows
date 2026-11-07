import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { CaretLeft } from '@phosphor-icons/react';
import { useIsDesktop } from '@/data/hooks';
import { useBack } from '@/lib/nav';
import { usePage } from '@/app/page';
import { setPageTitle, useParentTitle } from '@/app/navStore';

/**
 * True once `target` has scrolled up under the sticky `bar` (its bottom edge is above the
 * bar's bottom edge plus `slack`). The bar's height is read from the DOM, so a top safe
 * area of 0 and of 59px both work and a rotation re-arms the observer.
 */
function useUnderBar(target: RefObject<Element | null>, bar: RefObject<HTMLElement | null>, enabled: boolean, slack = 0) {
  const [under, setUnder] = useState(false);
  useEffect(() => {
    const el = target.current;
    const header = bar.current;
    if (!enabled || !el || !header) {
      setUnder(false);
      return;
    }
    let io: IntersectionObserver | undefined;
    const watch = () => {
      io?.disconnect();
      const edge = Math.round(header.getBoundingClientRect().height) + slack;
      io = new IntersectionObserver(([entry]) => setUnder(!entry.isIntersecting && entry.boundingClientRect.bottom < edge), {
        rootMargin: `-${edge}px 0px 0px 0px`,
      });
      io.observe(el);
    };
    const ro = new ResizeObserver(watch);
    ro.observe(header);
    watch();
    return () => {
      io?.disconnect();
      ro.disconnect();
    };
  }, [target, bar, enabled, slack]);
  return under;
}

interface ScreenProps {
  title: string;
  /** Small line under the large title. */
  subtitle?: ReactNode;
  /** Large collapsing title (tab roots). Detail screens use an inline title. */
  large?: boolean;
  /** Show a back button; string is its label, true defaults to "Back". */
  back?: string | boolean;
  /** Where back goes when there is no history (deep links from notifications). */
  backTo?: string;
  /** What other screens' back buttons call this one, when it differs from the title. */
  backTitle?: string;
  trailing?: ReactNode;
  /** Control row under the title, e.g. a segmented control. It sticks under the nav bar once the title has collapsed. */
  toolbar?: ReactNode;
  width?: 'normal' | 'wide' | 'full';
  /** A faint tinted glow behind the top of the screen (tab roots). */
  ambient?: boolean;
  children: ReactNode;
}

export function Screen({ title, subtitle, large = true, back, backTo = '/', backTitle, trailing, toolbar, width = 'normal', ambient = false, children }: ScreenProps) {
  const header = useRef<HTMLElement>(null);
  const largeTitle = useRef<HTMLHeadingElement>(null);
  const toolbarMark = useRef<HTMLDivElement>(null);
  // The inline title takes over a few px before the large one is fully tucked under the bar,
  // so the cross-fade overlaps instead of leaving the bar empty.
  const scrolled = useUnderBar(largeTitle, header, large, 8);
  const toolbarStuck = useUnderBar(toolbarMark, header, Boolean(toolbar));
  const desktop = useIsDesktop();
  const goBack = useBack(backTo);
  const page = usePage();
  // Back buttons follow iOS: they show the title of the screen underneath in this tab's stack.
  const prevTitle = useParentTitle(page?.id);

  useLayoutEffect(() => {
    if (page) setPageTitle(page.id, backTitle ?? title);
  }, [page, backTitle, title]);

  // RouteStack needs to know where Back goes: a screen opened from outside gets that screen under it, and the edge swipe needs a back button.
  const hasBack = Boolean(back);
  useLayoutEffect(() => {
    page?.report({ back: hasBack, backTo });
  }, [page, hasBack, backTo]);

  const maxW = width === 'full' ? '' : width === 'wide' ? 'max-w-[1080px]' : 'max-w-[760px]';
  const showInline = !large || scrolled;
  const backLabel = prevTitle || (typeof back === 'string' ? back : 'Back');

  return (
    <div className={`min-h-dvh ${ambient ? 'ambient' : ''}`}>
      <header
        ref={header}
        className={[
          'sticky top-0 z-20 transition-[background-color,box-shadow] duration-200',
          scrolled || !large ? 'material' : 'bg-transparent',
          // Once the toolbar is stuck underneath, it carries the hairline and the two read as one bar.
          (scrolled || !large) && !toolbarStuck ? 'hairline-b' : '',
        ].join(' ')}
        style={{ paddingTop: desktop ? 0 : 'var(--sat)' }}
      >
        <div className={`mx-auto grid h-[var(--nav-h)] grid-cols-[1fr_auto_1fr] items-center px-2 ${maxW}`}>
          <div data-back-cell className="flex min-w-0 items-center">
            {back ? (
              <button
                type="button"
                onClick={goBack}
                className="pressable group flex h-11 min-w-11 items-center gap-0.5 rounded-full pr-3 pl-1 text-ink hover:opacity-70 active:opacity-55"
              >
                <CaretLeft size={21} weight="bold" className="transition-transform duration-200 group-hover:-translate-x-0.5" aria-hidden />
                <BackLabel label={backLabel} />
              </button>
            ) : null}
          </div>
          <h2
            aria-hidden={large}
            className={[
              // Leaves each side ~104px, so a long title truncates before the back label does.
              'max-w-[min(60vw,calc(100vw-224px))] truncate text-center text-headline font-semibold transition-[opacity,transform] duration-300 ease-(--ease-out)',
              showInline ? 'translate-y-0 opacity-100' : 'translate-y-1 opacity-0',
            ].join(' ')}
          >
            {title}
          </h2>
          <div className="flex min-w-0 items-center justify-end gap-1 pr-1">{trailing}</div>
        </div>
      </header>

      {large ? (
        <div className={`mx-auto px-5 pt-1 pb-5 ${maxW}`}>
          <h1 ref={largeTitle} className="type-display text-large">
            {title}
          </h1>
          {subtitle ? <div className="mt-1.5 text-subhead text-ink-2">{subtitle}</div> : null}
        </div>
      ) : null}

      {toolbar ? (
        <>
          <div ref={toolbarMark} aria-hidden />
          <div
            className={[
              'sticky z-10 transition-[background-color,box-shadow] duration-200',
              toolbarStuck ? 'material hairline-b' : '',
            ].join(' ')}
            style={{ top: desktop ? 'var(--nav-h)' : 'calc(var(--sat) + var(--nav-h))' }}
          >
            <div className={`mx-auto px-4 pb-3 ${maxW}`}>{toolbar}</div>
          </div>
        </>
      ) : null}

      <div className={`mx-auto ${maxW}`}>
        <main id={page?.active ? 'main-content' : undefined} tabIndex={page?.active ? -1 : undefined} className={`screen-bottom-pad px-4 ${large ? '' : 'pt-3'}`}>
          {children}
        </main>
      </div>
    </div>
  );
}

/**
 * The back button's label, like UINavigationBar: the previous screen's title when it fits, else
 * "Back", else just the chevron (large text on a small iPhone), never a clipped "Setti…".
 */
function BackLabel({ label }: { label: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState<0 | 1 | 2>(0);
  /** Bumped when the cell's width changes, so the fit is checked again even if the label was already full. */
  const [gen, setGen] = useState(0);
  const shown = fit === 0 ? label : fit === 1 ? 'Back' : '';
  // A new label, or a new width for the bar's left cell (rotation, text size): try the full title again.
  useLayoutEffect(() => {
    setFit(0);
    // The cell is a grid item with min-width 0, so its width never depends on the label: no feedback loop.
    const cell = ref.current?.closest('[data-back-cell]');
    if (!cell) return;
    let width = cell.getBoundingClientRect().width;
    const ro = new ResizeObserver(([entry]) => {
      const w = entry.contentRect.width;
      if (Math.abs(w - width) < 1) return;
      width = w;
      setFit(0);
      setGen((g) => g + 1);
    });
    ro.observe(cell);
    return () => ro.disconnect();
  }, [label]);
  // Step down while it doesn't fit.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && shown && el.scrollWidth > el.clientWidth + 1) setFit((f) => (f < 2 ? ((f + 1) as 1 | 2) : f));
  }, [shown, gen]);
  return (
    <span ref={ref} className="max-w-[9rem] truncate text-body" aria-label={shown ? undefined : label}>
      {shown}
    </span>
  );
}

/** Section heading between groups on a screen: the display serif, small. */
export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mt-8 mb-2.5 flex items-end justify-between px-1">
      <h3 className="type-display text-title2">{children}</h3>
      {action}
    </div>
  );
}
