import { type RefObject, useEffect, useState } from 'react';

const NOTCH_PX = 100;
const LINE_PX = 34;
const DRAG_FROM_PX = 6;

/** Wie weit ein Mausrad oder Trackpad das Regal seitlich schiebt. */
export function wheelShift({
  deltaX,
  deltaY,
  deltaMode,
}: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode'>): number {
  const delta = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
  return deltaMode === 0
    ? delta
    : delta * (deltaMode === 1 ? LINE_PX : NOTCH_PX * 4);
}

/** Auf welchen Seiten noch etwas liegt. */
export function shelfEnds(row: {
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
}): { left: boolean; right: boolean } {
  const rest = row.scrollWidth - row.clientWidth;
  return {
    left: row.scrollLeft > 4,
    right: rest - row.scrollLeft > 4,
  };
}

/**
 * Ein waagerechtes Regal: Mausrad, Ziehen mit der Maus und Knöpfe schieben es.
 * Das Rad gilt im ganzen Raum, nicht nur genau über den Lautsprechern.
 */
export function useShelf(
  roomRef: RefObject<HTMLElement | null>,
  rowRef: RefObject<HTMLElement | null>,
  count: number,
) {
  const [ends, setEnds] = useState({ left: false, right: false });

  useEffect(() => {
    const room = roomRef.current;
    const row = rowRef.current;
    if (!room || !row) return;
    let target = row.scrollLeft;
    let frame = 0;
    let isMouseDown = false;
    let isDragging = false;
    let from = { x: 0, left: 0 };

    const look = () => {
      const next = shelfEnds(row);
      setEnds((old) =>
        old.left === next.left && old.right === next.right ? old : next,
      );
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
    };
    const glide = () => {
      const gap = target - row.scrollLeft;
      if (Math.abs(gap) < 1.5) {
        row.scrollLeft = target;
        frame = 0;
        return;
      }
      row.scrollLeft += gap * 0.2 + Math.sign(gap);
      frame = requestAnimationFrame(glide);
    };
    const onWheel = (event: WheelEvent) => {
      const rest = row.scrollWidth - row.clientWidth;
      if (event.ctrlKey || rest <= 0) return;
      event.preventDefault();
      const start = frame ? target : row.scrollLeft;
      target = Math.max(0, Math.min(rest, start + wheelShift(event)));
      if (!frame) frame = requestAnimationFrame(glide);
    };
    const onDown = (event: PointerEvent) => {
      const isField =
        event.target instanceof Element && event.target.closest('input');
      if (event.pointerType !== 'mouse' || event.button !== 0 || isField) {
        return;
      }
      stop();
      isMouseDown = true;
      isDragging = false;
      from = { x: event.clientX, left: row.scrollLeft };
    };
    const onMove = (event: PointerEvent) => {
      if (!isMouseDown) return;
      const moved = event.clientX - from.x;
      if (Math.abs(moved) > DRAG_FROM_PX) isDragging = true;
      if (isDragging) row.scrollLeft = from.left - moved;
    };
    const onUp = () => {
      isMouseDown = false;
    };
    // Wer schiebt, will den Lautsprecher unter der Maus nicht einschalten.
    const onClick = (event: MouseEvent) => {
      if (!isDragging) return;
      isDragging = false;
      event.preventDefault();
      event.stopPropagation();
    };

    const sizes = new ResizeObserver(look);
    sizes.observe(row);
    look();
    room.addEventListener('wheel', onWheel, { passive: false });
    row.addEventListener('scroll', look, { passive: true });
    row.addEventListener('pointerdown', onDown);
    row.addEventListener('click', onClick, true);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      stop();
      sizes.disconnect();
      room.removeEventListener('wheel', onWheel);
      row.removeEventListener('scroll', look);
      row.removeEventListener('pointerdown', onDown);
      row.removeEventListener('click', onClick, true);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [roomRef, rowRef, count]);

  const step = (direction: 1 | -1) => {
    const row = rowRef.current;
    row?.scrollBy({
      left: direction * row.clientWidth * 0.7,
      behavior: 'smooth',
    });
  };
  return { ends, step };
}
