import {
  animate,
  AnimatePresence,
  motion,
  type MotionValue,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from 'motion/react';
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { ConfirmDialog } from '../../../vendor/sonora/web/src/design-system/components.js';
import { SPRING } from '../../../vendor/sonora/web/src/studio/motion.js';
import type { Disc } from '../../shared/disc.js';
import { Case } from './Case.js';
import { cssValues } from './css-values.js';
import { RoundButton } from './RoundButton.js';
import { casePose, clampPlace, visibleBeside } from './shelf-model.js';
import { useDiscArt } from './useDiscArt.js';
import { describeBurns, describeDisc, shortDay } from './words.js';

const CASE_HEIGHT = 125;
/** Nur Hüllen neben der Mitte zeigen beim Drehen ihre Vorderseite. */
const FULL_NEAR = 2;
const WHEEL_STEP = 60;

function ShelfCase({
  disc,
  offset,
  index,
  position,
  gloss,
  lean,
  isOpen,
  isArriving,
  onClick,
}: {
  disc: Disc;
  offset: number;
  index: number;
  position: MotionValue<number>;
  gloss: MotionValue<number>;
  lean: MotionValue<number>;
  isOpen: boolean;
  /** Kommt frisch vom Brennen und gleitet von rechts ins Regal. */
  isArriving: boolean;
  onClick: () => void;
}) {
  const art = useDiscArt(disc);
  const lid = useSpring(0, { stiffness: 90, damping: 19 });
  useEffect(() => {
    lid.set(isOpen ? 1 : 0);
  }, [isOpen, lid]);
  const transform = useTransform(
    [position, lean, lid],
    ([place, tilt, open]: number[]) => {
      const { x, z, turn } = casePose(index - (place ?? 0));
      const front = 1 - (turn - 15) / 75;
      const aside = (open ?? 0) * 34;
      return `translate3d(calc(var(--mm) * ${(x + aside).toFixed(2)}), 0, calc(var(--mm) * ${(z + (open ?? 0) * 30).toFixed(2)})) rotateY(${(turn + ((tilt ?? 0) * 13 - (open ?? 0) * 6) * front).toFixed(2)}deg)`;
    },
  );
  return (
    <motion.div
      className="sf-place"
      initial={isArriving ? { x: '46vw', opacity: 1 } : { y: -90, opacity: 0 }}
      animate={{ x: 0, y: 0, opacity: 1 }}
      exit={{ y: -160, opacity: 0, transition: { duration: 0.34 } }}
      transition={{
        ...(isArriving ? SPRING.glide : SPRING.soft),
        delay: isArriving ? 0.1 : Math.min(9, Math.abs(offset)) * 0.028,
      }}
      style={{ zIndex: 200 - Math.abs(offset) }}
    >
      <motion.div
        className="sf-turn"
        style={{ transform, ...cssValues({ '--lid': lid, '--gloss': gloss }) }}
        onClick={onClick}
      >
        <Case
          plan={disc}
          art={art}
          date={shortDay(disc.burns.at(-1))}
          detail={Math.abs(offset) <= FULL_NEAR ? 'full' : 'spine'}
        />
      </motion.div>
    </motion.div>
  );
}

/** Das Regal mit allen CDs: blättern, herausziehen, aufklappen. */
export function ShelfScene({
  discs,
  selectedId,
  arrivingId,
  onSelect,
  onBurn,
  onEdit,
  onPlaylist,
  onPrint,
  onRemove,
}: {
  discs: readonly Disc[];
  selectedId: string | null;
  arrivingId: string | null;
  onSelect: (id: string) => void;
  onBurn: (disc: Disc) => void;
  onEdit: (disc: Disc) => void;
  onPlaylist: (disc: Disc) => void;
  onPrint: (disc: Disc) => void;
  onRemove: (disc: Disc) => void;
}) {
  const sceneRef = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState({ width: 1200, unit: 2.4 });
  const [openId, setOpenId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Disc | null>(null);
  const isStill = useReducedMotion() ?? false;
  const found = discs.findIndex(({ id }) => id === selectedId);
  const selected = found < 0 ? discs.length - 1 : found;
  const disc = discs[selected];
  const count = discs.length;
  // Beim ersten Blick läuft das Regal ein Stück ein.
  const position = useMotionValue(selected - (isStill ? 0 : 1.6));
  const gloss = useSpring(0, { stiffness: 120, damping: 22 });
  const lean = useSpring(0, { stiffness: 120, damping: 18 });

  useEffect(() => {
    if (isStill) {
      position.set(selected);
      return;
    }
    const controls = animate(position, selected, {
      type: 'spring',
      stiffness: 120,
      damping: 21,
    });
    return () => {
      controls.stop();
    };
  }, [isStill, position, selected]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const observer = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = scene;
      setFrame({
        width,
        unit: Math.max(
          1,
          Math.min(3.8, (height * 0.7) / CASE_HEIGHT, (width * 0.72) / 180),
        ),
      });
    });
    observer.observe(scene);
    return () => {
      observer.disconnect();
    };
  }, []);

  const step = useCallback(
    (by: number) => {
      const next = discs[clampPlace(selected + by, count)];
      if (next) onSelect(next.id);
    },
    [count, discs, onSelect, selected],
  );

  const wheelRest = useRef(0);
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    // React hängt Mausrad-Ereignisse passiv ein; hier darf die Seite nicht mit.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      wheelRest.current += event.deltaY + event.deltaX;
      if (Math.abs(wheelRest.current) < WHEEL_STEP) return;
      step(Math.sign(wheelRest.current));
      wheelRest.current = 0;
    };
    scene.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      scene.removeEventListener('wheel', onWheel);
    };
  }, [step]);

  const onKeyDown = (event: KeyboardEvent) => {
    const moves: Record<string, number> = {
      ArrowRight: 1,
      ArrowLeft: -1,
      ArrowDown: 1,
      ArrowUp: -1,
      PageDown: 8,
      PageUp: -8,
      Home: -count,
      End: count,
    };
    const by = moves[event.key];
    if (by !== undefined) {
      event.preventDefault();
      step(by);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setOpenId((id) => (id === disc?.id ? null : (disc?.id ?? null)));
    }
  };

  const panFrom = useRef<number | null>(null);
  const beside = visibleBeside(frame.width, frame.unit);
  if (!disc) return null;
  const isOpen = openId === disc.id;
  return (
    <div className="sf-layout">
      <motion.div
        ref={sceneRef}
        className="sf-scene"
        style={cssValues({ '--mm': `${frame.unit.toFixed(3)}px` })}
        role="slider"
        tabIndex={0}
        aria-label="CD-Regal durchblättern"
        aria-valuemin={1}
        aria-valuemax={count}
        aria-valuenow={selected + 1}
        aria-valuetext={`${disc.title}, ${describeDisc(disc)}`}
        onKeyDown={onKeyDown}
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const x = (event.clientX - box.left) / box.width - 0.5;
          gloss.set(-x);
          lean.set(x);
        }}
        onPointerLeave={() => {
          gloss.set(0);
          lean.set(0);
        }}
        onPanStart={() => {
          panFrom.current = selected;
        }}
        onPan={(_event, { offset }) => {
          if (panFrom.current === null) return;
          const next =
            discs[
              clampPlace(
                panFrom.current - Math.round(offset.x / (frame.unit * 34)),
                count,
              )
            ];
          if (next && next.id !== disc.id) onSelect(next.id);
        }}
        onPanEnd={() => {
          // Der Klick kommt erst nach dem Loslassen und zählt dann nicht.
          setTimeout(() => {
            panFrom.current = null;
          }, 60);
        }}
        onClickCapture={(event) => {
          if (panFrom.current !== null) event.stopPropagation();
        }}
      >
        {/* Ein eigener Raum: Sonst zerschneiden die Hüllen das Brett. */}
        <div className="sf-row" aria-hidden="true">
          <div className="sf-top" />
        </div>
        <div className="sf-edge" aria-hidden="true" />
        <div className="sf-row">
          <AnimatePresence>
            {discs.map((entry, index) =>
              Math.abs(index - selected) > beside ? null : (
                <ShelfCase
                  key={entry.id}
                  disc={entry}
                  index={index}
                  offset={index - selected}
                  position={position}
                  gloss={gloss}
                  lean={lean}
                  isOpen={isOpen && index === selected}
                  isArriving={entry.id === arrivingId}
                  onClick={() => {
                    if (index === selected) {
                      setOpenId(isOpen ? null : entry.id);
                    } else {
                      setOpenId(null);
                      onSelect(entry.id);
                    }
                  }}
                />
              ),
            )}
          </AnimatePresence>
        </div>
      </motion.div>

      <div className="sf-words">
        <div className="min-w-0 flex-1">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={disc.id}
              initial={{ opacity: 0, y: 22, filter: 'blur(8px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
              exit={{ opacity: 0, y: -22, filter: 'blur(8px)' }}
              transition={SPRING.soft}
            >
              <h2 className="st-display truncate text-[clamp(26px,3.2vw,44px)] font-semibold leading-[1.08]">
                {disc.title}
              </h2>
              <p className="st-tabular mt-1.5 truncate text-[15px] text-[var(--st-text-2)]">
                {disc.subtitle ? `${disc.subtitle}. ` : ''}
                {describeDisc(disc)}
              </p>
              <p className="mt-0.5 text-[15px] text-[var(--st-text-2)]">
                {describeBurns(disc)}
              </p>
            </motion.div>
          </AnimatePresence>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <RoundButton
            primary
            onClick={() => {
              onBurn(disc);
            }}
          >
            {disc.burns.length > 0 ? 'Noch einmal brennen' : 'Brennen'}
          </RoundButton>
          <RoundButton
            onClick={() => {
              onEdit(disc);
            }}
          >
            Bearbeiten
          </RoundButton>
          <RoundButton
            onClick={() => {
              onPlaylist(disc);
            }}
          >
            Als Playlist sichern
          </RoundButton>
          <RoundButton
            onClick={() => {
              onPrint(disc);
            }}
          >
            Hülle drucken
          </RoundButton>
          <RoundButton
            onClick={() => {
              setRemoving(disc);
            }}
          >
            Aus dem Regal nehmen
          </RoundButton>
        </div>
      </div>

      <ConfirmDialog
        open={removing !== null}
        title={`„${removing?.title ?? ''}“ aus dem Regal nehmen?`}
        description="Sonora merkt sich diese CD dann nicht mehr. Deine Musik und die gebrannte Scheibe bleiben, wie sie sind."
        confirmLabel="Herausnehmen"
        onCancel={() => {
          setRemoving(null);
        }}
        onConfirm={() => {
          if (removing) onRemove(removing);
          setRemoving(null);
        }}
      />
    </div>
  );
}
