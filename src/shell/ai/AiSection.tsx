import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import { SegmentedControl } from '../../../vendor/sonora/web/src/design-system/components.js';
import { SPRING } from '../../../vendor/sonora/web/src/studio/motion.js';
import {
  AI_MODELS,
  type AiModelId,
  type AiState,
  findAiModel,
} from '../../shared/ai.js';
import { RollingNumber } from './RollingNumber.js';
import { Tube } from './Tube.js';
import { rimLightFor, TUBE_HEAT, type TubeGlow } from './tubes.js';
import { readoutFor, type TubeAction } from './words.js';
import './ai.css';

const ACTIONS: Record<
  Exclude<TubeAction, 'none'>,
  { label: string; route: string }
> = {
  load: { label: 'Laden', route: 'ai/use' },
  resume: { label: 'Weiterladen', route: 'ai/use' },
  pause: { label: 'Anhalten', route: 'ai/pause' },
  use: { label: 'Benutzen', route: 'ai/use' },
};

function glowOf(ai: AiState, id: AiModelId): TubeGlow {
  if (!ai.installed.includes(id)) return 'ghost';
  if (ai.place !== 'here') return 'cold';
  return ai.model === id ? ai.mind : 'cold';
}

function grownOf(ai: AiState, id: AiModelId): number {
  if (ai.installed.includes(id)) return 1;
  const { download, begun } = ai;
  if (download?.model === id) return download.loaded / download.total;
  return begun[id] ?? 0;
}

/** Wo die KI denkt. Jedes Modell ist eine Röhre auf einem kleinen Verstärker. */
export function AiSection({
  ai,
  hasServer,
  onAction,
}: {
  ai: AiState;
  hasServer: boolean;
  onAction: (route: string, body?: Record<string, unknown>) => void;
}) {
  const [looked, setLooked] = useState<AiModelId | null>(null);
  const shown = findAiModel(looked ?? ai.download?.model ?? ai.model);
  const readout = readoutFor(ai, shown);
  const isOn = ai.place === 'here';
  const isLit = isOn && ai.installed.includes(ai.model);
  const litIndex = isLit
    ? AI_MODELS.findIndex(({ id }) => id === ai.model)
    : -1;
  const heat = isLit ? TUBE_HEAT[ai.mind] : 0;
  const other = hasServer ? 'Server' : 'Ollama';
  const action = readout.action === 'none' ? null : ACTIONS[readout.action];
  return (
    <section aria-label="KI">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 max-w-[40ch]">
          <p className="text-[16px] font-semibold">Wo denkt die KI?</p>
          <p className="mt-0.5 text-[14px] leading-snug text-[var(--st-text-2)]">
            {isOn
              ? 'Auf diesem PC, ohne Konto und ohne Cloud. Deine Musik bleibt, wo sie ist.'
              : hasServer
                ? 'Auf deinem Server. Dieser PC hat vielleicht mehr Kraft, dann geht es schneller.'
                : 'In Ollama, falls das hier läuft. Einstellen kannst du es in der Verwaltung.'}
          </p>
        </div>
        <SegmentedControl
          ariaLabel="Wo die KI denkt"
          value={ai.place}
          onChange={(place) => {
            onAction('ai/place', { place });
          }}
          options={[
            { value: 'server', label: other },
            { value: 'here', label: 'Dieser PC' },
          ]}
        />
      </div>

      <div className="ki-amp" data-on={isOn} data-lit={isLit}>
        <div className="ki-stage" role="group" aria-label="Modelle">
          {AI_MODELS.map(({ id, level, name }, index) => {
            const isShown = shown.id === id;
            const isInUse = index === litIndex;
            return (
              <motion.button
                key={id}
                type="button"
                className="ki-seat"
                aria-pressed={isShown}
                aria-label={`${level}, ${name}`}
                data-in-use={isInUse}
                data-mind={isInUse ? ai.mind : undefined}
                initial={{ opacity: 0, y: -46 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ ...SPRING.bouncy, delay: 0.12 + index * 0.07 }}
                onClick={() => {
                  setLooked(id);
                  if (ai.installed.includes(id) && !isInUse) {
                    onAction('ai/use', { model: id });
                  }
                }}
              >
                {isInUse && ai.mind !== 'asleep' && ai.mind !== 'waking' ? (
                  <motion.span
                    key="blitz"
                    aria-hidden="true"
                    className="ki-burst"
                    initial={{ scale: 0.3, opacity: 0.9 }}
                    animate={{ scale: 2.1, opacity: 0 }}
                    transition={{ duration: 1.1, ease: 'easeOut' }}
                  />
                ) : null}
                <motion.span
                  className="ki-lift"
                  initial={false}
                  animate={{ y: isShown ? -7 : 0 }}
                  whileHover={{ y: -10 }}
                  whileTap={{ y: 2 }}
                  transition={SPRING.bouncy}
                >
                  <Tube
                    model={id}
                    glow={glowOf(ai, id)}
                    grown={grownOf(ai, id)}
                    isGrowing={ai.download?.model === id}
                    rim={rimLightFor(index, litIndex, heat)}
                  />
                </motion.span>
                <span aria-hidden="true" className="ki-socket" />
              </motion.button>
            );
          })}
        </div>
        <div className="ki-front">
          {AI_MODELS.map(({ id, level }, index) => (
            <span key={id} className="ki-name" data-shown={shown.id === id}>
              {index === litIndex ? (
                <motion.span
                  layoutId="ki-spill"
                  className="ki-spill"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: heat }}
                  exit={{ opacity: 0 }}
                  transition={SPRING.glide}
                />
              ) : null}
              {shown.id === id ? (
                <motion.span
                  layoutId="ki-lamp"
                  className="ki-lamp"
                  transition={SPRING.snappy}
                />
              ) : null}
              <span className="relative">{level}</span>
            </span>
          ))}
        </div>
        <div className="ki-readout">
          <div className="min-w-0 flex-1" aria-live="polite">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.div
                key={`${shown.id}-${readout.action}-${readout.title}`}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -12, transition: { duration: 0.12 } }}
                transition={SPRING.soft}
              >
                <p className="st-display ki-title">
                  {readout.percent === null ? (
                    readout.title
                  ) : (
                    <>
                      <RollingNumber value={readout.percent} /> %
                    </>
                  )}
                </p>
                <p className="ki-text">{readout.text}</p>
              </motion.div>
            </AnimatePresence>
            <p className="ki-facts st-tabular">{readout.facts.join(' · ')}</p>
          </div>
          <div className="ki-keys">
            {action ? (
              <motion.button
                key={action.label}
                type="button"
                className="ki-key"
                data-main={readout.action !== 'pause'}
                initial={{ scale: 0.8, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                whileTap={{ scale: 0.94 }}
                transition={SPRING.bouncy}
                onClick={() => {
                  onAction(action.route, { model: shown.id });
                }}
              >
                {action.label}
              </motion.button>
            ) : null}
            {readout.canRemove ? (
              <button
                type="button"
                className="ki-key"
                onClick={() => {
                  onAction('ai/remove', { model: shown.id });
                }}
              >
                Entfernen
              </button>
            ) : null}
          </div>
        </div>
        <AnimatePresence initial={false}>
          {ai.problem ? (
            <motion.p
              role="alert"
              className="ki-problem"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={SPRING.soft}
            >
              <span>{ai.problem}</span>
            </motion.p>
          ) : null}
        </AnimatePresence>
      </div>
    </section>
  );
}
