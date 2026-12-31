import { type RefObject, useEffect, useRef } from 'react';
import { triggerHapticFeedback } from '../utils/gestures.js';

export type SwipeDirection = 'down' | 'up';

export interface Swipe {
  dx: number;
  dy: number;
  ms: number;
}

/** Kräftig genug: weit gezogen oder kürzer, aber schnell. */
export function closingSwipe(swipe: Swipe): SwipeDirection | null {
  const distance = Math.abs(swipe.dy);
  if (distance < Math.abs(swipe.dx) * 1.4) return null;
  const fast = distance / Math.max(1, swipe.ms) > 0.6;
  if (distance < 120 && !(distance >= 55 && fast)) return null;
  return swipe.dy > 0 ? 'down' : 'up';
}

/** Darf hier in diese Richtung geschlossen werden, oder rollt noch etwas? */
function atEdge(
  target: Element,
  root: Element,
  direction: SwipeDirection,
): boolean {
  for (let node: Element | null = target; node; node = node.parentElement) {
    const room = node.scrollHeight - node.clientHeight;
    const scrolls =
      room > 1 && /auto|scroll/.test(getComputedStyle(node).overflowY);
    if (scrolls) {
      if (direction === 'down' && node.scrollTop > 0) return false;
      if (direction === 'up' && node.scrollTop < room - 1) return false;
    }
    if (node === root) break;
  }
  return true;
}

/**
 * Ein kräftiger Wisch irgendwo auf der Fläche schließt sie. Die Fläche geht
 * dabei ein Stück mit dem Finger mit.
 */
export function useSwipeToClose(
  ref: RefObject<HTMLElement | null>,
  onClose: () => void,
  directions: readonly SwipeDirection[],
): void {
  const latest = useRef({ onClose, directions });
  latest.current = { onClose, directions };

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let start: {
      x: number;
      y: number;
      at: number;
      open: SwipeDirection[];
    } | null = null;

    const settle = () => {
      root.style.transition = 'translate 260ms cubic-bezier(0.2, 1.3, 0.4, 1)';
      root.style.translate = '';
    };
    const onStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      const target = event.target;
      start = null;
      if (event.touches.length !== 1 || !touch) return;
      if (!(target instanceof Element)) return;
      if (target.closest('input[type="range"]')) return;
      start = {
        x: touch.clientX,
        y: touch.clientY,
        at: event.timeStamp,
        open: latest.current.directions.filter((direction) =>
          atEdge(target, root, direction),
        ),
      };
    };
    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!start || !touch) return;
      const dy = touch.clientY - start.y;
      const direction = dy > 0 ? 'down' : 'up';
      root.style.transition = '';
      root.style.translate = start.open.includes(direction)
        ? `0 ${String(dy * 0.35)}px`
        : '';
    };
    const onEnd = (event: TouchEvent) => {
      const touch = event.changedTouches[0];
      const from = start;
      start = null;
      settle();
      if (!from || !touch) return;
      const direction = closingSwipe({
        dx: touch.clientX - from.x,
        dy: touch.clientY - from.y,
        ms: event.timeStamp - from.at,
      });
      if (direction && from.open.includes(direction)) {
        triggerHapticFeedback(10);
        latest.current.onClose();
      }
    };
    const onCancel = () => {
      start = null;
      settle();
    };

    const passive = { passive: true } as const;
    root.addEventListener('touchstart', onStart, passive);
    root.addEventListener('touchmove', onMove, passive);
    root.addEventListener('touchend', onEnd, passive);
    root.addEventListener('touchcancel', onCancel, passive);
    return () => {
      root.removeEventListener('touchstart', onStart);
      root.removeEventListener('touchmove', onMove);
      root.removeEventListener('touchend', onEnd);
      root.removeEventListener('touchcancel', onCancel);
    };
  }, [ref]);
}
