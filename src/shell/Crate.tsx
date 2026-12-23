import {
  animate,
  motion,
  type MotionValue,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from 'motion/react';
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { SPRING } from '../../vendor/sonora/web/src/studio/motion.js';
import type { CollectionView } from '../shared/state.js';
import {
  clampIndex,
  panSteps,
  sleevePose,
  VISIBLE_AHEAD,
  VISIBLE_BEHIND,
} from './crate-model.js';
import { isLoading } from './format.js';

export function coverUrl(coverId: string | null): string | null {
  return coverId
    ? `/api/v1/cover/${encodeURIComponent(coverId)}?size=512`
    : null;
}

export function viewKey(view: CollectionView): string {
  return `${view.kind}:${view.id}`;
}

function Sleeve({
  view,
  index,
  position,
  size,
  isFront,
  isRunning,
  onSelect,
}: {
  view: CollectionView;
  index: number;
  position: MotionValue<number>;
  size: number;
  isFront: boolean;
  isRunning: boolean;
  onSelect: () => void;
}) {
  const pose = useTransform(position, (value) =>
    sleevePose(index - value, size),
  );
  const transform = useTransform(
    pose,
    ({ y, z, rotateX }) =>
      `translate3d(0, ${y.toFixed(2)}px, ${z.toFixed(2)}px) rotateX(${rotateX.toFixed(2)}deg)`,
  );
  const opacity = useTransform(pose, (value) => value.opacity);
  const filter = useTransform(
    pose,
    (value) => `brightness(${value.brightness.toFixed(3)})`,
  );
  const loading = isLoading(view);
  const url = coverUrl(view.coverId);
  const hidden = `${String(Math.round((1 - view.progress) * 1000) / 10)}%`;

  return (
    <motion.div
      className="kf-sleeve"
      style={{ transform, opacity, zIndex: 500 - index }}
      onClick={onSelect}
    >
      {/* Neue Hüllen fallen von oben in die Kiste. */}
      <motion.div
        className="absolute inset-0"
        initial={{ y: -size * 1.9, rotate: -5 }}
        animate={{ y: 0, rotate: 0 }}
        transition={{ ...SPRING.soft, delay: Math.min(index, 8) * 0.045 }}
        style={{ filter }}
      >
        <motion.div
          className="absolute inset-0"
          initial={false}
          animate={{ y: loading && isFront ? '-46%' : '0%' }}
          transition={SPRING.glide}
        >
          <div className="kf-disc" data-spinning={loading && isRunning} />
        </motion.div>
        <div className="kf-card">
          {url ? (
            <>
              <img src={url} alt="" draggable={false} className="kf-pale" />
              <img
                src={url}
                alt=""
                draggable={false}
                style={{
                  clipPath: `inset(${hidden} 0 0 0)`,
                  transition: 'clip-path 700ms cubic-bezier(0.2, 0.9, 0.25, 1)',
                }}
              />
            </>
          ) : (
            <span className="st-display absolute inset-0 grid place-items-center bg-[linear-gradient(140deg,var(--st-raised),var(--st-accent-soft))] p-5 text-center text-[22px] font-semibold">
              {view.title}
            </span>
          )}
          {loading && view.progress > 0 ? (
            <span
              className="kf-edge"
              style={{
                top: hidden,
                transition: 'top 700ms cubic-bezier(0.2, 0.9, 0.25, 1)',
              }}
            />
          ) : null}
        </div>
      </motion.div>
    </motion.div>
  );
}

/** Die Kiste: mit Mausrad, Pfeiltasten, Ziehen oder Klick durchblättern. */
export function Crate({
  views,
  selected,
  onSelect,
  onOpen,
  isRunning,
  name,
}: {
  name: 'Koffer' | 'Regal';
  views: readonly CollectionView[];
  selected: number;
  onSelect: (index: number) => void;
  onOpen: () => void;
  isRunning: boolean;
}) {
  const sceneRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(280);
  const position = useMotionValue(selected);
  const isStill = useReducedMotion() ?? false;
  const count = views.length;

  useEffect(() => {
    if (isStill) {
      position.set(selected);
      return;
    }
    const controls = animate(position, selected, SPRING.soft);
    return () => {
      controls.stop();
    };
  }, [isStill, position, selected]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const observer = new ResizeObserver(() => {
      setSize(
        Math.round(
          Math.max(
            170,
            Math.min(400, scene.clientWidth * 0.62, scene.clientHeight * 0.52),
          ),
        ),
      );
    });
    observer.observe(scene);
    return () => {
      observer.disconnect();
    };
  }, []);

  const step = useCallback(
    (by: number) => {
      onSelect(clampIndex(selected + by, count));
    },
    [count, onSelect, selected],
  );

  const panRef = useRef<{ from: number } | null>(null);
  // React hängt Mausrad-Ereignisse passiv ein; hier darf die Seite nicht mit.
  const wheelRest = useRef(0);
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      wheelRest.current += event.deltaY + event.deltaX;
      if (Math.abs(wheelRest.current) < 48) return;
      step(Math.sign(wheelRest.current));
      wheelRest.current = 0;
    };
    scene.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      scene.removeEventListener('wheel', onWheel);
    };
  }, [step]);

  function onKeyDown(event: KeyboardEvent) {
    const moves: Record<string, number> = {
      ArrowDown: 1,
      ArrowRight: 1,
      ArrowUp: -1,
      ArrowLeft: -1,
      PageDown: 5,
      PageUp: -5,
      Home: -count,
      End: count,
    };
    const by = moves[event.key];
    if (by !== undefined) {
      event.preventDefault();
      step(by);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      onOpen();
    }
  }

  const front = views[selected];
  return (
    <motion.div
      ref={sceneRef}
      className="kf-scene"
      style={{
        ['--kf-size' as string]: `${String(size)}px`,
        ['--kf-front' as string]: `${String(Math.round(size * 0.52))}px`,
      }}
      role="slider"
      tabIndex={0}
      aria-label={`${name} durchblättern`}
      aria-orientation="vertical"
      aria-valuemin={1}
      aria-valuemax={count}
      aria-valuenow={selected + 1}
      aria-valuetext={front ? `${front.title}, ${front.subtitle}` : ''}
      onKeyDown={onKeyDown}
      onPanStart={() => {
        panRef.current = { from: selected };
      }}
      onPan={(_event, { offset }) => {
        const pan = panRef.current;
        if (!pan) return;
        const next = clampIndex(pan.from + panSteps(offset), count);
        if (next !== selected) onSelect(next);
      }}
      onPanEnd={() => {
        // Der Klick kommt erst nach dem Loslassen und zählt dann nicht.
        setTimeout(() => {
          panRef.current = null;
        }, 60);
      }}
      onClickCapture={(event) => {
        if (panRef.current) event.stopPropagation();
      }}
    >
      <div className="kf-stack">
        {views.map((view, index) => {
          const offset = index - selected;
          if (offset < -VISIBLE_AHEAD || offset > VISIBLE_BEHIND) return null;
          return (
            <Sleeve
              key={viewKey(view)}
              view={view}
              index={index}
              position={position}
              size={size}
              isFront={offset === 0}
              isRunning={isRunning}
              onSelect={() => {
                if (offset === 0) onOpen();
                else onSelect(index);
              }}
            />
          );
        })}
      </div>
      <motion.div
        className="kf-front pointer-events-none"
        initial={{ y: 120, opacity: 0, x: '-50%' }}
        animate={{ y: 0, opacity: 1, x: '-50%' }}
        transition={SPRING.glide}
      >
        <span className="kf-corner" data-side="left" />
        <span className="kf-corner" data-side="right" />
        <span className="kf-plate">
          <span className="text-[11px] font-medium opacity-65">Sonora</span>
          <span className="st-display text-[19px] font-semibold leading-none">
            Dein {name}
          </span>
        </span>
      </motion.div>
    </motion.div>
  );
}
