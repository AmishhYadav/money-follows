import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

export interface Box {
  width: number;
  /** The element's font size in px, so axis padding follows Dynamic Type. */
  em: number;
}

/** The width of an element (live) and its font size. Charts draw in real pixels, so text stays crisp. */
export function useBox<T extends HTMLElement>(): [RefObject<T | null>, Box] {
  const ref = useRef<T | null>(null);
  const [box, setBox] = useState<Box>({ width: 0, em: 16 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const width = Math.round(el.getBoundingClientRect().width);
      const em = parseFloat(getComputedStyle(el).fontSize) || 16;
      setBox((b) => (b.width === width && b.em === em ? b : { width, em }));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, box];
}

/** Height of one line of `text-caption` text for a given root size, plus a little air. */
export const captionHeight = (em: number) => Math.round(em * 0.706 * 1.33) + 6;
