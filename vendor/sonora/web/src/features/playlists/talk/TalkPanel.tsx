import type { AiWishProgress } from '@sonora/core';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  type CSSProperties,
  type FormEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import { ArrowUpIcon } from '../../../studio/icons.js';
import { MagicEye } from '../../../studio/MagicEye.js';
import { SPRING } from '../../../studio/motion.js';
import { EYE_LAYOUT_ID, receptionOf, resolveMoodAura } from '../wish-model.js';
import '../wish.css';
import type { Take } from './takes.js';
import { TakeStrip } from './TakeStrip.js';
import './talk.css';

const HINTS = [
  'Finde ich gut, aber …',
  'Nummer 3 raus',
  'Am Ende ruhiger',
  'Fang mit … an',
  'Nur 15 Titel',
] as const;

const BLOBS = [
  { left: '-30%', top: '-24%' },
  { left: '36%', top: '10%' },
] as const;

/** Wechselnde Beispiele im leeren Feld zeigen, was man sagen kann. */
function Hints() {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => {
      setIndex((prev) => (prev + 1) % HINTS.length);
    }, 3600);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  return (
    <span aria-hidden="true" className="tk-hint">
      <AnimatePresence initial={false} mode="wait">
        <motion.span
          key={index}
          initial={{ opacity: 0, y: 9 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -9 }}
          transition={{ duration: 0.22 }}
        >
          {HINTS[index]}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

/** Worte, die nacheinander aufleuchten: beim Lesen und beim Antworten. */
function Words({
  text,
  className,
  stepMs,
}: {
  text: string;
  className: string;
  stepMs: number;
}) {
  return (
    <p className={className}>
      {text.split(/\s+/).map((word, index) => (
        <span
          key={index}
          className="tk-word"
          style={{ animationDelay: `${String(index * stepMs)}ms` }}
        >
          {word}{' '}
        </span>
      ))}
    </p>
  );
}

const PHASES: Readonly<Record<AiWishProgress['phase'], string>> = {
  waking: 'Modell wird geladen',
  reading: 'Anfrage wird ausgewertet',
  choosing: 'Playlist wird angepasst',
};

/**
 * Das Gespräch neben der Playlist: Das magische Auge hört zu, antwortet und
 * schaut beim Umbauen hinüber. Auf dem Handy klebt es unten am Rand.
 */
export function TalkPanel({
  takes,
  currentId,
  suggestions,
  phase,
  isBusy,
  problem,
  onSay,
  onPick,
}: {
  takes: readonly Take[];
  currentId: number;
  suggestions: readonly string[];
  phase: AiWishProgress['phase'] | null;
  isBusy: boolean;
  problem: string | null;
  onSay: (message: string) => Promise<boolean>;
  onPick: (id: number) => void;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const [text, setText] = useState('');
  const [asked, setAsked] = useState('');
  const [isOpen, setIsOpen] = useState(true);
  const [isLooking, setIsLooking] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const take = takes.find(({ id }) => id === currentId);
  const aura = resolveMoodAura(
    [text, asked, ...takes.map(({ said }) => said)].filter(Boolean)[0] ?? '',
  );

  // Nach jeder neuen Fassung schaut das Auge kurz zur Playlist.
  const count = takes.length;
  const seen = useRef(count);
  useEffect(() => {
    if (seen.current === count) return;
    seen.current = count;
    setIsLooking(true);
    const timer = window.setTimeout(() => {
      setIsLooking(false);
    }, 1900);
    return () => {
      window.clearTimeout(timer);
    };
  }, [count]);

  // Auf dem Handy macht es sich nach dem Lesen klein, damit man Titel sieht.
  useEffect(() => {
    if (!isOpen || isBusy || problem) return;
    const rest = () => {
      if (!panelRef.current?.contains(document.activeElement)) setIsOpen(false);
    };
    const timer = window.setTimeout(rest, 9000);
    // Wer blättert, will die Titel sehen.
    window.addEventListener('touchmove', rest, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('touchmove', rest);
    };
  }, [count, isBusy, isOpen, problem]);

  async function say(message: string) {
    const said = message.trim();
    if (said.length < 2 || isBusy) return;
    setAsked(said);
    setIsOpen(true);
    setText('');
    const hasMouse = window.matchMedia('(pointer: fine)').matches;
    // Am Handy macht die Tastatur Platz, damit man beim Umbauen zuschauen kann.
    if (!hasMouse) inputRef.current?.blur();
    const isUnderstood = await onSay(said);
    // Hat es nicht geklappt, steht der Satz wieder da.
    if (!isUnderstood) setText((prev) => prev || said);
    if (hasMouse) {
      inputRef.current?.focus({ preventScroll: true });
    }
  }

  const mood = isBusy
    ? phase === 'waking'
      ? 'loading'
      : 'thinking'
    : problem
      ? 'trouble'
      : text.trim()
        ? 'loading'
        : 'ready';
  const gaze = isLooking
    ? { x: -1, y: 0.2 }
    : text && !isBusy
      ? { x: receptionOf(text) * 1.6 - 0.8, y: 0.9 }
      : undefined;

  return (
    <div
      ref={panelRef}
      className="tk-panel"
      data-open={isOpen || isBusy || problem !== null}
      data-busy={isBusy}
      onFocus={() => {
        setIsOpen(true);
      }}
      style={{ '--wi-speed': `${String(aura.speedSeconds)}s` } as CSSProperties}
    >
      <div aria-hidden="true" className="tk-light">
        {BLOBS.map(({ left, top }, index) => (
          <span
            key={index}
            className="wi-blob"
            style={
              {
                left,
                top,
                '--wi-color': aura.colors[index],
                animationDelay: `${String(index * -3.1)}s`,
              } as CSSProperties
            }
          />
        ))}
      </div>

      <motion.div
        layoutId={EYE_LAYOUT_ID}
        transition={SPRING.glide}
        className="tk-eye"
      >
        <MagicEye mood={mood} progress={0.3} winks={count - 1} gaze={gaze} />
      </motion.div>

      <div className="tk-fold tk-fold--say">
        <div className="tk-say" role="status">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={isBusy ? 'busy' : (problem ?? `take-${String(currentId)}`)}
              initial={reduceMotion ? false : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={SPRING.soft}
            >
              {isBusy ? (
                <>
                  <Words
                    key={asked}
                    text={asked}
                    className="tk-reply tk-reply--mine"
                    stepMs={150}
                  />
                  <p className="tk-note">{PHASES[phase ?? 'reading']} …</p>
                </>
              ) : problem ? (
                <p role="alert" className="tk-reply">
                  {problem}
                </p>
              ) : (
                <Words
                  text={take?.reply ?? ''}
                  className="tk-reply"
                  stepMs={34}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      <div className="tk-fold tk-fold--takes">
        <div>
          <TakeStrip
            takes={takes}
            currentId={currentId}
            isBusy={isBusy}
            onPick={onPick}
          />
        </div>
      </div>

      <div className="tk-fold tk-fold--ideas">
        <div className="tk-ideas" role="group" aria-label="Vorschläge">
          <AnimatePresence initial={false} mode="popLayout">
            {suggestions.map((idea) => (
              <motion.button
                key={idea}
                layout={reduceMotion ? false : 'position'}
                type="button"
                disabled={isBusy}
                initial={{ opacity: 0, scale: 0.7 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.7 }}
                whileTap={{ scale: 0.92 }}
                transition={SPRING.bouncy}
                onClick={() => {
                  void say(idea);
                }}
                className="tk-idea"
              >
                {idea}
              </motion.button>
            ))}
          </AnimatePresence>
        </div>
      </div>

      <form
        className="tk-form ai-glow"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void say(text);
        }}
      >
        <input
          ref={inputRef}
          type="text"
          enterKeyHint="send"
          autoComplete="off"
          maxLength={500}
          aria-label="Gewünschte Änderung"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
          }}
          className="tk-input"
        />
        {text ? null : <Hints />}
        <motion.button
          type="submit"
          aria-label="Absenden"
          disabled={isBusy || text.trim().length < 2}
          whileTap={{ scale: 0.84 }}
          transition={SPRING.bouncy}
          className="tk-send"
        >
          <ArrowUpIcon size={20} />
        </motion.button>
      </form>
    </div>
  );
}
