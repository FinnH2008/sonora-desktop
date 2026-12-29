import type { Track } from '@sonora/core';
import { type RefObject, useCallback, useLayoutEffect, useRef } from 'react';

interface Row {
  top: number;
  element: HTMLElement;
}

/** So weit über den Bildschirm hinaus wird noch bewegt. */
const MARGIN = 240;
const GLIDE = 'cubic-bezier(0.3, 1.18, 0.4, 1)';
const STEP_MS = 38;

function readRows(list: HTMLElement): Map<string, Row> {
  const origin = list.getBoundingClientRect().top;
  const rows = new Map<string, Row>();
  for (const element of list.querySelectorAll<HTMLElement>('[data-track-id]')) {
    const id = element.dataset['trackId'];
    const box = element.getBoundingClientRect();
    if (box.bottom < -MARGIN || box.top > window.innerHeight + MARGIN) continue;
    if (id) rows.set(id, { top: box.top - origin, element });
  }
  return rows;
}

/** Was geht, rutscht als Abzug zur Seite weg; das Original ist schon fort. */
function dismiss(list: HTMLElement, rows: readonly Row[]): void {
  if (rows.length === 0) return;
  const layer = document.createElement('ul');
  layer.className = 'tk-ghosts';
  layer.setAttribute('aria-hidden', 'true');
  layer.inert = true;
  const exits = rows.map(({ element, top }, index) => {
    element.style.top = `${String(top)}px`;
    layer.append(element);
    return element.animate(
      [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: 'translateX(-90px) rotate(-2.5deg)' },
      ],
      {
        duration: 340,
        delay: index * STEP_MS,
        easing: 'cubic-bezier(0.5, 0, 0.9, 0.5)',
        fill: 'both',
      },
    ).finished;
  });
  list.append(layer);
  void Promise.allSettled(exits).then(() => {
    layer.remove();
  });
}

function rebuild(list: HTMLElement, before: ReadonlyMap<string, Row>): void {
  const after = readRows(list);
  const ids = new Set(
    [...list.querySelectorAll<HTMLElement>('[data-track-id]')].map(
      (element) => element.dataset['trackId'],
    ),
  );
  const leaving = [...before]
    .filter(([id]) => !ids.has(id))
    .map(([, row]) => row);
  dismiss(list, leaving);
  const pause = leaving.length > 0 ? 220 : 0;
  let arrivals = 0;
  for (const [id, { element, top }] of after) {
    const old = before.get(id);
    if (old) {
      if (Math.abs(old.top - top) < 1) continue;
      element.animate(
        [
          { transform: `translateY(${String(old.top - top)}px)` },
          { transform: 'none' },
        ],
        { duration: 640, delay: pause, easing: GLIDE, fill: 'backwards' },
      );
      continue;
    }
    element.animate(
      [
        { opacity: 0, transform: 'translateX(70px) scale(0.96)' },
        { opacity: 1, transform: 'none' },
      ],
      {
        duration: 520,
        delay: pause + 180 + Math.min(arrivals, 14) * STEP_MS,
        easing: GLIDE,
        fill: 'backwards',
      },
    );
    arrivals += 1;
  }
}

/**
 * Baut die Titelliste sichtbar um. `capture` hält den Stand kurz vor der
 * Änderung fest; danach gehen, gleiten und kommen die Zeilen von selbst.
 */
export function useRebuild(
  ref: RefObject<HTMLElement | null>,
  tracks: readonly Track[],
): () => void {
  const before = useRef<Map<string, Row> | null>(null);
  useLayoutEffect(() => {
    const rows = before.current;
    before.current = null;
    if (rows && ref.current) rebuild(ref.current, rows);
  }, [ref, tracks]);
  return useCallback(() => {
    const isStill = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches;
    if (isStill || !ref.current) return;
    before.current = new Map(
      [...readRows(ref.current)].map(([id, { top, element }]) => [
        id,
        { top, element: element.cloneNode(true) as HTMLElement },
      ]),
    );
  }, [ref]);
}
