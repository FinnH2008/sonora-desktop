import { motion, Reorder, useDragControls } from 'motion/react';
import { useEffect, useRef } from 'react';
import {
  CloseIcon,
  GripIcon,
} from '../../../vendor/sonora/web/src/studio/icons.js';
import { SPRING } from '../../../vendor/sonora/web/src/studio/motion.js';
import type { DiscTrack } from '../../shared/disc.js';
import { formatLength } from './sleeve-model.js';

function Row({
  track,
  number,
  color,
  isHot,
  isTooLong,
  onHover,
  onRemove,
  onMove,
}: {
  track: DiscTrack;
  number: number;
  color: string;
  isHot: boolean;
  isTooLong: boolean;
  onHover: (id: string | null) => void;
  onRemove: () => void;
  onMove: (by: -1 | 1) => void;
}) {
  const controls = useDragControls();
  const rowRef = useRef<HTMLLIElement>(null);
  const byPointer = useRef(false);
  // Zeigt jemand auf einen Ring, kommt seine Zeile ins Bild.
  useEffect(() => {
    if (isHot && !byPointer.current) {
      rowRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [isHot]);
  return (
    <Reorder.Item
      ref={rowRef}
      value={track.id}
      dragListener={false}
      dragControls={controls}
      exit={{ opacity: 0, x: 40, transition: { duration: 0.16 } }}
      whileDrag={{
        scale: 1.02,
        zIndex: 5,
        boxShadow: 'var(--st-shadow-cover)',
      }}
      transition={SPRING.snappy}
      className="bt-track"
      data-hot={isHot}
      onPointerEnter={() => {
        byPointer.current = true;
        onHover(track.id);
      }}
      onPointerLeave={() => {
        byPointer.current = false;
        onHover(null);
      }}
    >
      <span className="bt-dot" style={{ background: color }} />
      <span className="st-tabular w-6 shrink-0 text-right text-[13px] text-[var(--st-text-2)]">
        {number}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14.5px] font-medium leading-tight">
          {track.title}
        </span>
        <span className="block truncate text-[13px] leading-snug text-[var(--st-text-2)]">
          {isTooLong ? 'Zu lang für eine CD' : track.artist}
        </span>
      </span>
      <span className="st-tabular text-[13px] text-[var(--st-text-2)]">
        {formatLength(track.durationMs)}
      </span>
      <motion.button
        type="button"
        whileTap={{ scale: 0.8 }}
        className="bt-tool"
        aria-label={`${track.title} von der CD nehmen`}
        onClick={onRemove}
      >
        <CloseIcon size={15} />
      </motion.button>
      <button
        type="button"
        className="bt-tool cursor-grab touch-none"
        aria-label={`${track.title} verschieben. Pfeiltasten hoch und runter.`}
        onPointerDown={(event) => {
          controls.start(event);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
          event.preventDefault();
          onMove(event.key === 'ArrowUp' ? -1 : 1);
        }}
      >
        <GripIcon size={16} />
      </button>
    </Reorder.Item>
  );
}

/** Alle Titel der Reihe nach, mit einer Zeile, wo die nächste CD beginnt. */
export function TrackRows({
  parts,
  tooLong,
  hotId,
  colorOf,
  onHover,
  onOrder,
}: {
  parts: readonly (readonly DiscTrack[])[];
  tooLong: readonly DiscTrack[];
  hotId: string | null;
  colorOf: (track: DiscTrack) => string;
  onHover: (id: string | null) => void;
  onOrder: (tracks: DiscTrack[]) => void;
}) {
  const all = [...parts.flat(), ...tooLong];
  const sort = (ids: string[]) => {
    const byId = new Map(all.map((track) => [track.id, track]));
    onOrder(ids.flatMap((id) => byId.get(id) ?? []));
  };
  const move = (id: string, by: number) => {
    const ids = all.map((track) => track.id);
    const from = ids.indexOf(id);
    const to = Math.max(0, Math.min(ids.length - 1, from + by));
    ids.splice(to, 0, ...ids.splice(from, 1));
    sort(ids);
  };
  const row = (track: DiscTrack, number: number) => (
    <Row
      key={track.id}
      track={track}
      number={number}
      color={colorOf(track)}
      isHot={track.id === hotId}
      isTooLong={tooLong.includes(track)}
      onHover={onHover}
      onRemove={() => {
        onHover(null);
        onOrder(all.filter(({ id }) => id !== track.id));
      }}
      onMove={(by) => {
        move(track.id, by);
      }}
    />
  );
  return (
    <Reorder.Group
      axis="y"
      as="ol"
      values={all.map(({ id }) => id)}
      onReorder={sort}
      className="bt-tracks"
      layoutScroll
    >
      {parts.flatMap((part, index) => [
        ...(parts.length > 1
          ? [
              <motion.li
                layout="position"
                key={`cd-${String(index)}`}
                className="bt-part"
                transition={SPRING.snappy}
              >
                CD {index + 1}
              </motion.li>,
            ]
          : []),
        ...part.map((track, place) => row(track, place + 1)),
      ])}
      {tooLong.map((track) => row(track, 0))}
    </Reorder.Group>
  );
}
