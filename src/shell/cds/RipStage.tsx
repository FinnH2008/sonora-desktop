import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  SegmentedControl,
  Switch,
} from '../../../vendor/sonora/web/src/design-system/components.js';
import {
  SPRING,
  staggerDelay,
} from '../../../vendor/sonora/web/src/studio/motion.js';
import { callDesktop } from '../../shared/desktop-client.js';
import {
  RIP_NOTICE,
  type RipAlbum,
  type RipSettings,
  type RipView,
} from '../../shared/rip.js';
import { DATA_END, DATA_START } from './disc-geometry.js';
import { type DiscLook, DiscSurface } from './DiscSurface.js';
import './rip.css';

const COLORS = ['#ff6a3d', '#ffc14d', '#4fd1a5', '#4d8dff', '#b36bff'];
const HINTS: Record<RipSettings['format'], string> = {
  flac: 'Verlustfrei, klingt genau wie die CD.',
  mp3: 'Klein und spielt überall.',
  m4a: 'AAC mit 256 kbit/s, gut für iPhone und Mac.',
};

const clock = (seconds: number) =>
  `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`;

/** Die Titel als Ringe auf der Scheibe, so breit wie sie lang sind. */
function useLook(album: RipAlbum | null, view: RipView): DiscLook {
  const rings = useMemo(() => {
    const tracks = album?.tracks ?? [];
    const total = tracks.reduce((sum, { seconds }) => sum + seconds, 0) || 1;
    let from = DATA_START;
    return tracks.map(({ seconds }, index) => {
      const to = from + ((DATA_END - DATA_START) * seconds) / total;
      const ring = { from, to, color: COLORS[index % COLORS.length] ?? '' };
      from = to;
      return ring;
    });
  }, [album]);
  const { phase, progress } = view.job;
  const at = DATA_START + (DATA_END - DATA_START) * progress;
  const isReading = phase === 'ripping';
  return {
    rings,
    hovered: -1,
    burnt: phase === 'done' ? DATA_END : 0,
    laser: isReading ? at : null,
    plan: isReading ? 0.3 : 0.8,
    reveal: DATA_END,
    isSpinning: isReading || phase === 'looking',
  };
}

/** Eine Musik-CD in die eigene Sammlung holen. */
export function RipStage({
  view,
  onProblem,
  onBack,
}: {
  view: RipView;
  onProblem: (message: string) => void;
  onBack: () => void;
}) {
  const { job, settings, isAgreed } = view;
  const [choice, setChoice] = useState(0);
  const [album, setAlbum] = useState<RipAlbum | null>(null);
  const [numbers, setNumbers] = useState<ReadonlySet<number>>(new Set());

  const send = useCallback(
    (route: string, body?: Record<string, unknown>) => {
      callDesktop(route, body).catch((error: unknown) => {
        onProblem(
          error instanceof Error ? error.message : 'Das hat nicht geklappt.',
        );
      });
    },
    [onProblem],
  );

  // Eine alte Liste vom letzten Mal passt vielleicht nicht zur CD von jetzt.
  const [wasStale] = useState(
    () => job.phase === 'ready' || job.phase === 'failed',
  );
  useEffect(() => {
    if (isAgreed && wasStale) send('rip/look');
  }, [isAgreed, wasStale, send]);

  // Sobald der Hinweis bestätigt ist, sieht Sonora selbst nach.
  useEffect(() => {
    if (isAgreed && job.phase === 'idle') send('rip/look');
  }, [isAgreed, job.phase, send]);

  // Neue Vorschläge ersetzen, was bisher im Formular stand.
  const found = JSON.stringify(job.albums);
  useEffect(() => {
    const first = (JSON.parse(found) as RipAlbum[])[0] ?? null;
    setChoice(0);
    setAlbum(first);
    setNumbers(new Set(first?.tracks.map(({ number }) => number)));
  }, [found]);

  const look = useLook(album, view);
  const percent = Math.floor(job.progress * 100);
  const current = album?.tracks.find(({ number }) => number === job.track);

  return (
    <div className="rip">
      <motion.div
        className="rip-disc"
        initial={{ scale: 0.7, rotate: -40, opacity: 0 }}
        animate={{ scale: 1, rotate: 0, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 70, damping: 15 }}
      >
        <DiscSurface look={look} />
        {album?.releaseId && job.phase !== 'idle' ? (
          <motion.img
            key={album.releaseId}
            src={`/__desktop/rip/cover/${album.releaseId}`}
            alt=""
            className="rip-cover"
            initial={{ opacity: 0, y: 40 }}
            animate={{ opacity: 1, y: 0 }}
            transition={SPRING.soft}
            onError={(event) => {
              event.currentTarget.hidden = true;
            }}
          />
        ) : null}
      </motion.div>

      <div className="rip-side">
        <button type="button" className="rip-back st-focus" onClick={onBack}>
          Zurück zum Regal
        </button>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={isAgreed ? job.phase : 'notice'}
            className="rip-step"
            initial={{ opacity: 0, x: 40, filter: 'blur(10px)' }}
            animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }}
            exit={{ opacity: 0, x: -30, filter: 'blur(10px)' }}
            transition={SPRING.glide}
          >
            {!isAgreed ? (
              <>
                <h2 className="rip-title st-display">Bevor es losgeht</h2>
                <p className="rip-text">{RIP_NOTICE}</p>
                <LegalLink />
                <button
                  type="button"
                  className="bt-burn"
                  onClick={() => {
                    send('rip/agree');
                  }}
                >
                  Verstanden, nur für mich
                </button>
              </>
            ) : job.phase === 'idle' || job.phase === 'looking' ? (
              <>
                <h2 className="rip-title st-display">CD wird gelesen</h2>
                <p className="rip-text">
                  Titel und Cover werden dabei gesucht.
                </p>
              </>
            ) : job.phase === 'failed' ? (
              <>
                <h2 className="rip-title st-display">Das hat nicht geklappt</h2>
                <p className="rip-text" role="alert">
                  {job.problem}
                </p>
                <button
                  type="button"
                  className="bt-burn"
                  onClick={() => {
                    send('rip/look');
                  }}
                >
                  Noch einmal versuchen
                </button>
              </>
            ) : job.phase === 'ripping' ? (
              <>
                <p className="rip-text !mb-0">{album?.title}</p>
                <p className="bt-percent st-display st-tabular">
                  {percent}
                  <span>%</span>
                </p>
                <p className="rip-text" aria-live="polite">
                  {current
                    ? `Titel ${String(current.number)}: ${current.title}`
                    : 'Gleich geht es los.'}
                </p>
                <button
                  type="button"
                  className="rip-quiet st-focus"
                  onClick={() => {
                    send('rip/cancel');
                  }}
                >
                  Abbrechen
                </button>
              </>
            ) : job.phase === 'done' ? (
              <>
                <h2 className="rip-title st-display">Liegt in deiner Musik</h2>
                <p className="rip-text break-all">{job.folder}</p>
                <button
                  type="button"
                  className="bt-burn"
                  onClick={() => {
                    send('rip/dismiss');
                  }}
                >
                  Nächste CD
                </button>
              </>
            ) : album ? (
              <>
                {job.albums.length > 1 ? (
                  <div
                    className="rip-choices"
                    role="group"
                    aria-label="Ausgabe"
                  >
                    {job.albums.map((each, index) => (
                      <button
                        key={`${each.releaseId ?? ''}${String(index)}`}
                        type="button"
                        aria-pressed={index === choice}
                        className="rip-choice st-focus"
                        onClick={() => {
                          setChoice(index);
                          setAlbum(each);
                        }}
                      >
                        {each.title}
                        {each.year ? `, ${each.year}` : ''}
                      </button>
                    ))}
                  </div>
                ) : null}
                <input
                  className="rip-name st-display"
                  aria-label="Name des Albums"
                  value={album.title}
                  maxLength={200}
                  onChange={(event) => {
                    setAlbum({ ...album, title: event.target.value });
                  }}
                />
                <div className="rip-by">
                  <input
                    aria-label="Künstler"
                    placeholder="Künstler"
                    value={album.artist}
                    maxLength={200}
                    onChange={(event) => {
                      setAlbum({ ...album, artist: event.target.value });
                    }}
                  />
                  <input
                    aria-label="Jahr"
                    placeholder="Jahr"
                    className="rip-year"
                    inputMode="numeric"
                    value={album.year}
                    maxLength={4}
                    onChange={(event) => {
                      setAlbum({ ...album, year: event.target.value });
                    }}
                  />
                </div>
                <p className="rip-source">
                  {job.source === 'musicbrainz'
                    ? 'Namen von MusicBrainz. Du kannst alles ändern.'
                    : job.source === 'cdtext'
                      ? 'Namen von der CD selbst. Du kannst alles ändern.'
                      : 'Zu dieser CD gibt es keine Angaben. Trage die Namen hier ein.'}
                </p>
                <ol className="rip-tracks">
                  {album.tracks.map((track, index) => (
                    <motion.li
                      key={track.number}
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{
                        ...SPRING.soft,
                        delay: staggerDelay(index, 0.025),
                      }}
                    >
                      <input
                        type="checkbox"
                        aria-label={`Titel ${String(track.number)} einlesen`}
                        checked={numbers.has(track.number)}
                        onChange={() => {
                          const next = new Set(numbers);
                          if (!next.delete(track.number)) {
                            next.add(track.number);
                          }
                          setNumbers(next);
                        }}
                      />
                      <span className="rip-number st-tabular">
                        {track.number}
                      </span>
                      <input
                        aria-label={`Name von Titel ${String(track.number)}`}
                        value={track.title}
                        maxLength={200}
                        onChange={(event) => {
                          setAlbum({
                            ...album,
                            tracks: album.tracks.map((each) =>
                              each.number === track.number
                                ? { ...each, title: event.target.value }
                                : each,
                            ),
                          });
                        }}
                      />
                      <span className="rip-time st-tabular">
                        {clock(track.seconds)}
                      </span>
                    </motion.li>
                  ))}
                </ol>
                <div className="rip-settings">
                  <SegmentedControl
                    ariaLabel="Format"
                    value={settings.format}
                    onChange={(format) => {
                      send('rip/settings', { format });
                    }}
                    options={[
                      { value: 'flac', label: 'FLAC' },
                      { value: 'mp3', label: 'MP3' },
                      { value: 'm4a', label: 'AAC' },
                    ]}
                  />
                  {settings.format === 'mp3' ? (
                    <SegmentedControl
                      ariaLabel="Qualität"
                      value={settings.mp3}
                      onChange={(mp3) => {
                        send('rip/settings', { mp3 });
                      }}
                      options={[
                        { value: '320', label: '320 kbit/s' },
                        { value: 'v0', label: 'Variabel' },
                        { value: '192', label: '192 kbit/s' },
                      ]}
                    />
                  ) : null}
                  <p className="rip-source">{HINTS[settings.format]}</p>
                  <Switch
                    label="Jede Stelle doppelt lesen"
                    description="Langsamer, hilft bei zerkratzten CDs."
                    checked={settings.isCareful}
                    onChange={(isCareful) => {
                      send('rip/settings', { isCareful });
                    }}
                  />
                  <Switch
                    label="Danach auswerfen"
                    checked={settings.ejectAfter}
                    onChange={(ejectAfter) => {
                      send('rip/settings', { ejectAfter });
                    }}
                  />
                  <div className="rip-folder">
                    <span title={view.folder}>
                      {/* Gekürzt wird vorn, gelesen trotzdem von links. */}
                      <bdi dir="ltr">{view.folder}</bdi>
                    </span>
                    <button
                      type="button"
                      className="rip-quiet st-focus"
                      onClick={() => {
                        send('rip/folder');
                      }}
                    >
                      Ordner ändern
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  className="bt-burn"
                  disabled={numbers.size === 0 || !album.title.trim()}
                  onClick={() => {
                    send('rip/start', { album, numbers: [...numbers] });
                  }}
                >
                  {numbers.size === 1
                    ? 'Einen Titel einlesen'
                    : `${String(numbers.size)} Titel einlesen`}
                </button>
                <p className="rip-fine">{RIP_NOTICE}</p>
                <LegalLink />
              </>
            ) : null}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

/** Die ganze Seite zu Urheberrecht und Haftung, im Browser. */
function LegalLink() {
  return (
    <a
      className="rip-fine rip-legal"
      href="https://github.com/FinnH2008/Sonora/blob/main/docs/rechtliches.md"
      target="_blank"
      rel="noreferrer"
    >
      Rechtliches und Copyright ↗
    </a>
  );
}
