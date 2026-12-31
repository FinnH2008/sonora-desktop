import { motion } from 'motion/react';
import { Switch } from '../../vendor/sonora/web/src/design-system/components.js';
import { SPRING } from '../../vendor/sonora/web/src/studio/motion.js';
import type { DesktopState, UpdateState } from '../shared/state.js';

const clock = new Intl.DateTimeFormat('de-DE', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function describe({ status, version, problem }: UpdateState): string {
  switch (status) {
    case 'ready':
      return `Sonora ${version ?? ''} ist bereit`;
    case 'loading':
      return `Sonora ${version ?? ''} wird geladen`;
    case 'checking':
      return 'Sucht nach Updates …';
    case 'failed':
      return problem ?? 'Das hat nicht geklappt.';
    case 'current':
      return 'Du hast die neueste Fassung';
    case 'idle':
      return 'Updates';
  }
}

/** Neue Fassungen aus dem Repository, von selbst oder auf Knopfdruck. */
export function UpdateRow({
  state: { update, settings, version },
  onAction,
}: {
  state: DesktopState;
  onAction: (route: string, body?: Record<string, unknown>) => void;
}) {
  if (!update) return null;
  const { status, notes, progress } = update;
  const isBusy = status === 'checking' || status === 'loading';
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0" aria-live="polite">
          {/* Ohne Ausblenden: Schnelle Wechsel dürfen nie hängen bleiben. */}
          <motion.p
            key={status}
            className="text-[16px] font-semibold"
            initial={{ y: 10, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={SPRING.snappy}
          >
            {describe(update)}
          </motion.p>
          <p className="text-[14px] text-[var(--st-text-2)]">
            {status === 'ready'
              ? 'Der Neustart dauert ein paar Sekunden, die Warteschlange bleibt.'
              : `Du nutzt Sonora ${version}${
                  update.checkedAt
                    ? `. Zuletzt geprüft um ${clock.format(update.checkedAt)}`
                    : ''
                }`}
          </p>
        </div>
        {status === 'ready' ? (
          <motion.button
            type="button"
            className="h-11 rounded-full bg-[var(--st-text)] px-5 text-[15px] font-semibold text-[var(--st-bg)]"
            initial={{ scale: 0.6 }}
            animate={{ scale: 1 }}
            whileTap={{ scale: 0.95 }}
            transition={SPRING.bouncy}
            onClick={() => {
              onAction('update/install');
            }}
          >
            Jetzt einspielen
          </motion.button>
        ) : (
          <button
            type="button"
            disabled={isBusy}
            className="h-11 rounded-full bg-[var(--st-fill)] px-5 text-[15px] font-semibold transition-opacity disabled:opacity-40"
            onClick={() => {
              onAction('update/look');
            }}
          >
            {status === 'checking' ? 'Wird gesucht …' : 'Nach Updates suchen'}
          </button>
        )}
      </div>
      {status === 'loading' ? (
        <div className="kf-light mt-4">
          <motion.div
            className="h-full origin-left bg-[var(--st-accent)]"
            initial={false}
            animate={{ scaleX: progress }}
            transition={SPRING.soft}
          />
        </div>
      ) : null}
      {status === 'ready' && notes.length > 0 ? (
        <ul className="mt-4 space-y-1.5">
          {notes.map((note, index) => (
            <motion.li
              key={note}
              className="flex gap-3 text-[14.5px] leading-snug text-[var(--st-text-2)]"
              initial={{ opacity: 0, x: -14 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ ...SPRING.soft, delay: 0.1 + index * 0.05 }}
            >
              <span aria-hidden="true" className="text-[var(--st-accent)]">
                •
              </span>
              {note}
            </motion.li>
          ))}
        </ul>
      ) : null}
      <div className="mt-4">
        <Switch
          label="Automatisch aktualisieren"
          description="Lädt neue Fassungen von GitHub und spielt sie beim Beenden ein."
          checked={settings.autoUpdate}
          onChange={(autoUpdate) => {
            onAction('settings', { autoUpdate });
          }}
        />
      </div>
    </div>
  );
}
