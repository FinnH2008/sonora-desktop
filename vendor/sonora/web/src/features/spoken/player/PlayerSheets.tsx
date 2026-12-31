import { motion } from 'motion/react';
import type { CSSProperties } from 'react';
import { Button, Sheet, Slider } from '../../../design-system/components.js';
import { SPRING, staggerDelay } from '../../../studio/motion.js';
import { triggerHapticFeedback } from '../../../utils/gestures.js';
import { clock, rateLabel, roughDuration } from '../format.js';
import { spokenPlayer } from './instance.js';
import { itemChapters, MAX_RATE, MIN_RATE } from './spoken-player.js';
import {
  useNow,
  useSpoken,
  useSpokenChapterIndex,
  useSpokenSecond,
} from './useSpoken.js';

export type PlayerSheet = 'rate' | 'sleep' | 'chapters';

const RATES = [1, 1.2, 1.35, 1.5, 1.75, 2];
const SLEEP_MINUTES = [10, 20, 30, 45, 60];

function Chips({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap gap-2">{children}</div>;
}

function Chip({
  label,
  isActive,
  index,
  onClick,
}: {
  label: string;
  isActive: boolean;
  index: number;
  onClick: () => void;
}) {
  return (
    <motion.button
      type="button"
      aria-pressed={isActive}
      className="kk-chip st-focus"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING.soft, delay: staggerDelay(index, 0.03) }}
      whileTap={{ scale: 0.93 }}
      onClick={() => {
        triggerHapticFeedback(8);
        onClick();
      }}
    >
      {label}
    </motion.button>
  );
}

export function RateSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const player = spokenPlayer();
  const { rate, durationSec } = useSpoken();
  const left = Math.max(0, durationSec - useSpokenSecond());
  return (
    <Sheet open={open} onClose={onClose} title="Tempo" size="sm">
      <div className="space-y-6 pb-2">
        <div className="flex items-end gap-5">
          <span
            aria-hidden="true"
            className="kk-metronome"
            style={
              { '--kk-beat': `${(1.2 / rate).toFixed(2)}s` } as CSSProperties
            }
          >
            <span />
          </span>
          <div>
            <p className="kk-serif text-[44px] leading-none">
              {rateLabel(rate)}
            </p>
            <p className="mt-2 text-[14px] text-[var(--st-text-2)]">
              {durationSec > 0
                ? `So bist du in ${roughDuration(left / rate)} durch`
                : 'Die Stimme behält ihre Höhe'}
            </p>
          </div>
        </div>
        <Slider
          label="Tempo"
          min={MIN_RATE}
          max={MAX_RATE}
          step={0.05}
          value={rate}
          valueText={rateLabel(rate)}
          onChange={(next) => {
            player.setRate(next);
          }}
        />
        <Chips>
          {RATES.map((value, index) => (
            <Chip
              key={value}
              index={index}
              label={rateLabel(value)}
              isActive={rate === value}
              onClick={() => {
                player.setRate(value);
              }}
            />
          ))}
        </Chips>
      </div>
    </Sheet>
  );
}

export function SleepSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const player = spokenPlayer();
  const { item, sleep } = useSpoken();
  const hasChapters = item !== null && itemChapters(item).length > 1;
  const now = useNow(open && sleep?.kind === 'time');
  const choose = (value: number | 'chapter' | null) => {
    player.setSleep(value);
    onClose();
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Schlaf-Timer"
      subtitle="Zum Schluss wird es langsam leiser."
      size="sm"
    >
      <div className="space-y-6 pb-2">
        {sleep ? (
          <div className="flex items-center justify-between gap-4">
            <p className="kk-serif st-tabular text-[34px] leading-none">
              {sleep.kind === 'time'
                ? clock((sleep.until - now) / 1000)
                : 'Bis Kapitelende'}
            </p>
            <Button
              variant="secondary"
              onClick={() => {
                choose(null);
              }}
            >
              Timer ausschalten
            </Button>
          </div>
        ) : null}
        <Chips>
          {SLEEP_MINUTES.map((minutes, index) => (
            <Chip
              key={minutes}
              index={index}
              label={`${String(minutes)} Min.`}
              isActive={false}
              onClick={() => {
                choose(minutes);
              }}
            />
          ))}
          {hasChapters ? (
            <Chip
              index={SLEEP_MINUTES.length}
              label="Bis Kapitelende"
              isActive={sleep?.kind === 'chapter'}
              onClick={() => {
                choose('chapter');
              }}
            />
          ) : null}
        </Chips>
      </div>
    </Sheet>
  );
}

export function ChaptersSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const player = spokenPlayer();
  const { item, durationSec } = useSpoken();
  const current = useSpokenChapterIndex();
  const chapters = item ? itemChapters(item) : [];
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Kapitel"
      subtitle={`${String(chapters.length)} Kapitel, ${roughDuration(durationSec)}`}
    >
      <ol>
        {chapters.map((chapter, index) => {
          const isCurrent = index === current;
          const end = chapters[index + 1]?.startSec ?? durationSec;
          return (
            <li key={`${String(index)}-${String(chapter.startSec)}`}>
              <button
                type="button"
                aria-current={isCurrent}
                data-autofocus={isCurrent ? '' : undefined}
                className="kk-chapter st-focus"
                onClick={() => {
                  triggerHapticFeedback(8);
                  player.seek(chapter.startSec);
                  player.play();
                  onClose();
                }}
              >
                <span className="kk-chapter__number">{index + 1}</span>
                <span className="min-w-0 flex-1">{chapter.title}</span>
                <span className="st-tabular shrink-0 text-[14px] text-[var(--st-text-2)]">
                  {clock(Math.max(0, end - chapter.startSec))}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </Sheet>
  );
}
