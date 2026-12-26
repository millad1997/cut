import { useLayoutEffect, useState, type RefObject } from 'react';

/** Size of an element in CSS pixels, kept up to date. */
export function useSize(ref: RefObject<HTMLElement | null>): { w: number; h: number } {
  const [size, set] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => set((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    const o = new ResizeObserver(read);
    o.observe(el); read();
    return () => o.disconnect();
  }, [ref]);
  return size;
}
