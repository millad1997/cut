import type { PointerEvent as ReactPointerEvent } from 'react';

export interface Follow {
  /** Distance since the press, in CSS pixels. Not called until the pointer has really moved. */
  move(dx: number, dy: number, e: PointerEvent): void;
  /** `moved` tells a drag from a click. `keep` is false when Escape or the system cut it short. */
  end(moved: boolean, keep: boolean, e: PointerEvent | null): void;
  cursor?: string;
}
/** Follows one press from start to finish, even when the pointer leaves the element or the element is redrawn. */
export function follow(e: ReactPointerEvent<Element>, o: Follow): void {
  if (e.button !== 0) return;
  e.preventDefault(); e.stopPropagation();
  const id = e.pointerId, x = e.clientX, y = e.clientY;
  let moved = false;
  const move = (m: PointerEvent) => {
    if (m.pointerId !== id || (!moved && Math.hypot(m.clientX - x, m.clientY - y) < 3)) return;
    if (!moved) { moved = true; if (o.cursor) document.documentElement.style.setProperty('--drag', o.cursor); document.body.classList.toggle('dragging', !!o.cursor); }
    o.move(m.clientX - x, m.clientY - y, m);
  };
  const stop = (keep: boolean, last: PointerEvent | null) => {
    removeEventListener('pointermove', move, true); removeEventListener('pointerup', up, true); removeEventListener('pointercancel', cancel, true); removeEventListener('keydown', key, true);
    document.body.classList.remove('dragging');
    o.end(moved, keep, last);
  };
  const up = (m: PointerEvent) => { if (m.pointerId === id) stop(true, m); }, cancel = (m: PointerEvent) => { if (m.pointerId === id) stop(false, null); };
  const key = (k: KeyboardEvent) => { if (k.key === 'Escape') { k.preventDefault(); k.stopPropagation(); stop(false, null); } };
  addEventListener('pointermove', move, true); addEventListener('pointerup', up, true); addEventListener('pointercancel', cancel, true); addEventListener('keydown', key, true);
}
