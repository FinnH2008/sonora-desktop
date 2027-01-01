import type { Album, Artist } from '@sonora/core';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { PlusIcon } from '../../components/StudioIcons.js';
import { Button, Skeleton } from '../../design-system/components.js';
import { SPRING } from '../../studio/motion.js';
import type { PlaylistUi } from './playlist-helpers.js';
import type { PlaylistRoute } from './playlist-routes.js';
import { LabeledSlider, ToolHeading } from './PlaylistParts.js';
import { PlaylistTalk } from './talk/PlaylistTalk.js';
import { useTalk } from './talk/takes.js';
import { SleepingEye } from './SleepingEye.js';
import { WishStage } from './WishStage.js';
import { MagicEyeIcon } from '../../studio/icons.js';
import { chooseAi } from '../../utils/own-ai.js';

const EXAMPLES = [
  'Ruhiges Klavier für einen verregneten Sonntag',
  'Treibende Elektronik zum Laufen, ab 120 BPM',
  'Etwas Warmes und Akustisches zum Kochen',
] as const;

/** Beim ersten Mal holt Sonora das Modell selbst; so sieht man, wie weit es ist. */
function ModelDownload({ percent }: { percent: number | null }) {
  return (
    <div className="max-w-[56ch] space-y-3">
      <p className="flex items-baseline gap-3">
        <span className="st-display st-tabular text-[34px] leading-none">
          {percent === null ? '…' : `${String(percent)} %`}
        </span>
        <span className="text-[15px] font-semibold">
          KI-Modell wird geladen
        </span>
      </p>
      <div
        role="progressbar"
        aria-label="Download des KI-Modells"
        aria-valuemin={0}
        aria-valuemax={100}
        {...(percent === null ? {} : { 'aria-valuenow': percent })}
        className="h-1 overflow-hidden rounded-full bg-[var(--st-hairline-strong)]"
      >
        <motion.div
          className="h-full origin-left rounded-full bg-[var(--st-accent)]"
          initial={{ scaleX: 0 }}
          animate={{ scaleX: (percent ?? 0) / 100 }}
          transition={SPRING.glide}
        />
      </div>
      <p className="text-[14px] leading-relaxed text-[var(--st-text-2)]">
        Das passiert nur einmal und dauert je nach Leitung ein paar Minuten. Du
        kannst die Seite verlassen.
      </p>
    </div>
  );
}

export function DescribePage({
  albums,
  artists,
  ui,
  onSaved,
}: {
  albums: readonly Album[];
  artists: readonly Artist[];
  ui: PlaylistUi;
  onSaved: (route: PlaylistRoute) => void;
}) {
  const { talk, setTalk } = useTalk('beschreiben');
  const [busy, setBusy] = useState(false);
  const statusQuery = useQuery({
    queryKey: ['ai-playlists', 'status'],
    queryFn: () => sonoraApi.getAiPlaylistsStatus(),
    // Beim Aussuchen erzählt der Server, wie weit der Wunsch ist.
    refetchInterval: (query) =>
      busy
        ? 900
        : // In der App kann sich nebenan jederzeit ändern, wer hier denkt.
          query.state.data?.download || chooseAi
          ? 2000
          : false,
  });
  const libraryCovers = useMemo(
    () => albums.filter((album) => album.coverArtPath).map(({ id }) => id),
    [albums],
  );
  const artistNames = useMemo(() => artists.map(({ name }) => name), [artists]);
  const download = statusQuery.data?.download ?? null;
  const isEnabled = statusQuery.data?.enabled === true;
  useEffect(() => {
    if (!isEnabled) return;
    sonoraApi.wakeAi().catch(() => {
      // Ältere Server kennen das nicht; dann lädt das Modell beim Wunsch.
    });
  }, [isEnabled]);
  const [prompt, setPrompt] = useState('');
  const [limit, setLimit] = useState(25);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = prompt.trim();
    if (trimmed.length < 3) {
      setError('Beschreibe kurz, was du hören möchtest.');
      return;
    }
    setBusy(true);
    setError(null);
    // Gleich nachsehen, was die KI macht, statt auf die nächste Runde zu warten.
    window.setTimeout(() => {
      void statusQuery.refetch();
    }, 250);
    try {
      const { translation, tracks, draft, promptInjectionFiltered } =
        await sonoraApi.generateAiPlaylist({
          prompt: trimmed,
          limit,
          saveAs: 'none',
          isPublic: false,
        });
      if (tracks.length === 0) {
        setError(
          'Dazu ist in deiner Mediathek nichts zu finden. Beschreib es etwas anders.',
        );
        return;
      }
      const { name, explanation, strategy } = translation;
      setTalk({
        title: name,
        description: explanation,
        rules: strategy.kind === 'smart_rules' ? strategy.rules : undefined,
        currentId: 1,
        takes: [
          {
            id: 1,
            said: trimmed,
            reply: promptInjectionFiltered
              ? `${explanation} Ein Teil deiner Eingabe wurde aus Sicherheitsgründen ignoriert.`
              : explanation,
            tracks,
            addedIds: [],
            draft,
          },
        ],
      });
      window.scrollTo({ top: 0 });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Das hat nicht geklappt. Versuch es noch einmal.',
      );
      // Vielleicht lädt das Modell gerade erst; dann zeigt die Seite, wie weit.
      void statusQuery.refetch();
    } finally {
      setBusy(false);
    }
  }

  if (talk) {
    return (
      <PlaylistTalk
        talk={talk}
        ui={ui}
        actions={
          <button
            type="button"
            onClick={() => {
              setPrompt('');
              setTalk(null);
            }}
            className="st-focus mb-5 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full bg-[var(--st-fill)] px-4 text-[14px] font-semibold"
          >
            <PlusIcon className="h-4 w-4" />
            Neuer Wunsch
          </button>
        }
        onChange={setTalk}
        onSaved={(route) => {
          setTalk(null);
          onSaved(route);
        }}
      />
    );
  }
  if (statusQuery.isLoading) return <Skeleton variant="row" count={4} />;

  return (
    <div className="space-y-7">
      <ToolHeading title="Beschreiben">
        Sag in eigenen Worten, was du hören möchtest. Die KI läuft bei dir zu
        Hause und sucht in deiner Mediathek. Danach kannst du die Playlist mit
        ihr anpassen.
      </ToolHeading>

      {statusQuery.data?.enabled === false ? (
        chooseAi ? (
          <SleepingEye
            dreams={EXAMPLES}
            action={
              <button
                type="button"
                onClick={chooseAi}
                className="st-focus inline-flex min-h-12 cursor-pointer items-center rounded-full bg-white px-6 text-[15px] font-semibold text-[#100b12] transition-transform active:scale-95"
              >
                KI aussuchen
              </button>
            }
          >
            <h2>Noch kein KI-Modell</h2>
            Such dir ein Modell aus. Es läuft dann nur auf diesem PC und braucht
            kein Konto.
          </SleepingEye>
        ) : (
          <SleepingEye dreams={EXAMPLES}>
            <h2>Die KI ist ausgeschaltet</h2>
            Auf diesem Server ist sie noch ausgeschaltet. Wer ihn verwaltet,
            kann sie in der Verwaltung unter „KI“ einschalten.
          </SleepingEye>
        )
      ) : (
        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="space-y-5 [&>:not(.wi)]:max-w-[980px]"
          noValidate
        >
          <WishStage
            text={prompt}
            isBusy={busy}
            progress={statusQuery.data?.wish}
            libraryCovers={libraryCovers}
            artistNames={artistNames}
            winks={0}
          >
            <textarea
              aria-label="Beschreibe, was du hören möchtest"
              rows={3}
              maxLength={500}
              value={prompt}
              onChange={(event) => {
                setPrompt(event.target.value);
                setError(null);
              }}
              placeholder="Beschreibe, was du hören möchtest"
              className="wi-text"
            />
            <div
              role="group"
              aria-label="Beispiele"
              className="mt-4 flex flex-wrap gap-2"
            >
              {EXAMPLES.map((example) => (
                <motion.button
                  key={example}
                  type="button"
                  whileTap={{ scale: 0.95 }}
                  transition={SPRING.bouncy}
                  onClick={() => {
                    setPrompt(example);
                    setError(null);
                  }}
                  className="min-h-11 cursor-pointer rounded-full bg-black/30 px-4 py-2 text-left text-[13px] font-medium text-white"
                >
                  {example}
                </motion.button>
              ))}
            </div>
          </WishStage>
          <LabeledSlider
            label="Länge"
            valueText={`${String(limit)} Titel`}
            min={1}
            max={120}
            step={1}
            value={limit}
            onChange={setLimit}
          />
          {download ? (
            <ModelDownload percent={download.percent} />
          ) : (error ?? statusQuery.data?.problem) ? (
            <p role="alert" className="sn-text-danger text-[14px]">
              {error ?? statusQuery.data?.problem}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="submit"
              variant="primary"
              className="lm"
              disabled={busy || download !== null}
            >
              {busy ? 'Wird ausgesucht …' : 'Aussuchen lassen'}
            </Button>
            {chooseAi && statusQuery.data ? (
              <button
                type="button"
                aria-label={`Berechnet von ${statusQuery.data.model}. Ändern`}
                onClick={chooseAi}
                className="st-focus inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full px-4 text-[14px] text-[var(--st-text-2)] transition-colors hover:bg-[var(--st-fill)] hover:text-[var(--st-text)]"
              >
                <MagicEyeIcon className="h-4 w-4" />
                {statusQuery.data.model}
              </button>
            ) : null}
          </div>
          {busy ? (
            <p className="text-[14px] text-[var(--st-text-2)]">
              Ohne Grafikkarte dauert das oft bis zu einer Minute.
            </p>
          ) : null}
        </form>
      )}
    </div>
  );
}
