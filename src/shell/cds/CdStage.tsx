import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { SearchIcon } from '../../../vendor/sonora/web/src/studio/icons.js';
import { SPRING } from '../../../vendor/sonora/web/src/studio/motion.js';
import { callDesktop } from '../../shared/desktop-client.js';
import {
  type BurnerState,
  type Disc,
  type DiscPlan,
  type DiscTrack,
} from '../../shared/disc.js';
import { formatTracks } from '../format.js';
import { BurnTable } from './BurnTable.js';
import { AskTube } from './AskTube.js';
import { EmptyShelf } from './EmptyShelf.js';
import { MusicPicker } from './MusicPicker.js';
import { PrintSheet } from './PrintSheet.js';
import { RipStage } from './RipStage.js';
import { VERIFY_KEY } from './words.js';
import type { RipView } from '../../shared/rip.js';
import { findDiscs } from './shelf-model.js';
import { ShelfScene } from './ShelfScene.js';
import './cds.css';
import './sleeve.css';
import './case.css';
import './shelf.css';
import './table.css';

const NEW_DISC: DiscPlan = {
  id: null,
  title: 'Meine CD',
  subtitle: '',
  format: 'audio',
  style: 'mosaic',
  isLevelled: true,
  tracks: [],
};
/** Ab so vielen CDs lohnt sich eine Suche. */
const SEARCH_FROM = 7;

function toPlan({
  id,
  title,
  subtitle,
  format,
  style,
  isLevelled,
  tracks,
}: DiscPlan): DiscPlan {
  return { id, title, subtitle, format, style, isLevelled, tracks };
}

/** Eine CD ohne Namen gibt es im Regal nicht. */
function named(plan: DiscPlan): DiscPlan {
  return plan.title.trim() ? plan : { ...plan, title: NEW_DISC.title };
}

/** Alle CDs aus dem Regal, die älteste zuerst. */
function useDiscs(revision: number): Disc[] | null {
  const [discs, setDiscs] = useState<Disc[] | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    fetch('/__desktop/cds', { signal: abort.signal })
      .then((response) => response.json() as Promise<{ discs: Disc[] }>)
      .then(({ discs: found }) => {
        setDiscs(found.toReversed());
      })
      .catch(() => {
        if (!abort.signal.aborted) setDiscs((before) => before ?? []);
      });
    return () => {
      abort.abort();
    };
  }, [revision]);
  return discs;
}

/** CDs: das Regal, der Brenntisch und alles dazwischen. */
export function CdStage({
  burner,
  rip,
  request,
  onProblem,
  onOpen,
  onLeave,
}: {
  burner: BurnerState;
  rip: RipView;
  /** Aus der Oberfläche kam „Auf CD brennen“. */
  request: DiscPlan | null;
  onProblem: (message: string) => void;
  /** Zeigt eine Seite der Oberfläche. */
  onOpen: (hash: string) => void;
  onLeave: () => void;
}) {
  const discs = useDiscs(burner.shelf.revision);
  const [draft, setDraft] = useState<DiscPlan | null>(request);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [arrivingId, setArrivingId] = useState<string | null>(null);
  const [isPicking, setPicking] = useState(false);
  const [printing, setPrinting] = useState<Disc | null>(null);
  const [query, setQuery] = useState('');
  const { job } = burner;
  // Läuft schon ein Einlesen, führt der Weg gleich wieder dorthin.
  const [isRipping, setRipping] = useState(
    rip.job.phase === 'ripping' || rip.job.phase === 'done',
  );
  /** Zur KI: Aus dem Gespräch dort lässt sich die Playlist brennen. */
  const askAi = () => {
    setPicking(false);
    onOpen('#/playlists/neu-beschreiben');
  };

  useEffect(() => {
    if (request) setDraft(request);
  }, [request]);

  useEffect(() => {
    void callDesktop('cds/watch', { on: true }).catch(() => undefined);
    return () => {
      void callDesktop('cds/watch', { on: false }).catch(() => undefined);
    };
  }, []);

  const run = useCallback(
    async <T,>(route: string, body?: Record<string, unknown>) => {
      try {
        return await callDesktop<T>(route, body);
      } catch (error) {
        onProblem(
          error instanceof Error ? error.message : 'Das hat nicht geklappt.',
        );
        return null;
      }
    },
    [onProblem],
  );

  const add = (tracks: readonly DiscTrack[], from?: DiscPlan) => {
    const before = draft ?? from ?? NEW_DISC;
    const known = new Set(before.tracks.map(({ id }) => id));
    setDraft({
      ...before,
      tracks: [...before.tracks, ...tracks.filter(({ id }) => !known.has(id))],
    });
  };

  const toShelf = (id: string) => {
    setQuery('');
    setSelectedId(id);
    setArrivingId(id);
    setDraft(null);
  };

  const shown = useMemo(
    () => (discs ? findDiscs(discs, query) : null),
    [discs, query],
  );
  const taken = useMemo(
    () => new Set((draft?.tracks ?? []).map(({ id }) => id)),
    [draft],
  );
  const table = job?.plan ?? draft;

  return (
    <div className="cd-stage">
      <AnimatePresence mode="popLayout" initial={false}>
        {isRipping && !job ? (
          <motion.div
            key="rip"
            className="cd-view"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 1.05 }}
            transition={SPRING.glide}
          >
            <RipStage
              view={rip}
              onProblem={onProblem}
              onBack={() => {
                setRipping(false);
                if (rip.job.phase !== 'ripping') void run('rip/dismiss');
              }}
            />
          </motion.div>
        ) : table ? (
          <motion.div
            key="table"
            className="cd-view"
            initial={{ opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 1.06 }}
            transition={SPRING.glide}
          >
            <BurnTable
              plan={table}
              burner={burner}
              onChange={setDraft}
              onAdd={() => {
                setPicking(true);
              }}
              onBack={() => {
                setDraft(null);
              }}
              onSave={() => {
                if (!draft) return;
                void run<{ disc: Disc }>('cds/save', {
                  plan: toPlan(named(draft)),
                }).then((saved) => {
                  if (saved) toShelf(saved.disc.id);
                });
              }}
              onBurn={(mayErase) => {
                void run('cds/burn', {
                  plan: toPlan(named(table)),
                  mayErase,
                  verify: localStorage.getItem(VERIFY_KEY) !== 'off',
                });
              }}
              onEject={() => {
                void run('cds/eject');
              }}
              onCancel={() => {
                void run('cds/cancel');
              }}
              onDismiss={() => {
                setDraft(toPlan(table));
                void run('cds/dismiss');
              }}
              onFinish={() => {
                if (job?.plan.id) toShelf(job.plan.id);
                void run('cds/dismiss');
              }}
              onLeave={onLeave}
            />
          </motion.div>
        ) : shown ? (
          <motion.div
            key="shelf"
            className="cd-view"
            initial={{ opacity: 0, scale: 1.04 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={SPRING.glide}
          >
            {discs?.length === 0 ? (
              <EmptyShelf
                onStart={() => {
                  setPicking(true);
                }}
                onAskAi={askAi}
                onRip={() => {
                  setRipping(true);
                }}
              />
            ) : (
              <>
                <div className="cd-tools">
                  {(discs?.length ?? 0) >= SEARCH_FROM ? (
                    <label className="cd-search">
                      <SearchIcon size={17} />
                      <input
                        type="search"
                        value={query}
                        placeholder="CD oder Titel suchen"
                        aria-label="Im CD-Regal suchen"
                        onChange={(event) => {
                          setQuery(event.target.value);
                        }}
                      />
                    </label>
                  ) : null}
                  <span className="flex-1" />
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.95 }}
                    className="cd-new"
                    onClick={() => {
                      setRipping(true);
                    }}
                  >
                    CD einlesen
                  </motion.button>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.95 }}
                    className="cd-new"
                    onClick={askAi}
                  >
                    <AskTube />
                    Von der KI
                  </motion.button>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.95 }}
                    className="cd-new"
                    onClick={() => {
                      setPicking(true);
                    }}
                  >
                    Neue CD
                  </motion.button>
                </div>
                {shown.length === 0 ? (
                  <p className="m-auto text-[16px] text-[var(--st-text-2)]">
                    Keine deiner CDs passt dazu.
                  </p>
                ) : (
                  <ShelfScene
                    discs={shown}
                    selectedId={selectedId}
                    arrivingId={arrivingId}
                    onSelect={(id) => {
                      setSelectedId(id);
                      setArrivingId(null);
                    }}
                    onBurn={(disc) => {
                      setDraft(toPlan(disc));
                    }}
                    onEdit={(disc) => {
                      setDraft(toPlan(disc));
                    }}
                    onPlaylist={(disc) => {
                      void run<{ id: string; missing: string[] }>(
                        'cds/playlist',
                        { plan: toPlan(disc) },
                      ).then((made) => {
                        if (!made) return;
                        if (made.missing.length > 0) {
                          onProblem(
                            `${formatTracks(made.missing.length)} ${made.missing.length === 1 ? 'ist' : 'sind'} nicht mehr in deiner Musik.`,
                          );
                        }
                        onOpen(`#/playlists/${encodeURIComponent(made.id)}`);
                      });
                    }}
                    onPrint={setPrinting}
                    onRemove={(disc) => {
                      const at = shown.indexOf(disc);
                      const next = shown[at + 1] ?? shown[at - 1];
                      setSelectedId(next?.id ?? null);
                      void run('cds/remove', { id: disc.id });
                    }}
                  />
                )}
              </>
            )}
          </motion.div>
        ) : null}
      </AnimatePresence>

      <MusicPicker
        open={isPicking && !job}
        title={draft ? 'Musik dazulegen' : 'Musik für die CD auswählen'}
        taken={taken}
        onProblem={onProblem}
        onAskAi={draft ? undefined : askAi}
        onClose={() => {
          setPicking(false);
        }}
        onPlan={(plan) => {
          setPicking(false);
          add(plan.tracks, { ...plan, tracks: [] });
        }}
        onTrack={(track) => {
          add([track]);
        }}
      />
      <PrintSheet
        disc={printing}
        onProblem={onProblem}
        onClose={() => {
          setPrinting(null);
        }}
      />
    </div>
  );
}
