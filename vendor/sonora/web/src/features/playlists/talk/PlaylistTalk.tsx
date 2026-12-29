import type { PlaylistDetailResponse } from '@sonora/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
import { SonoraApiClientError, sonoraApi } from '../../../client.js';
import {
  PlusIcon,
  QueueListIcon,
  RefreshIcon,
} from '../../../components/StudioIcons.js';
import { Sheet, useToast } from '../../../design-system/components.js';
import { SheetAction } from '../../../design-system/Sheet.js';
import { usePlayer } from '../../../player/PlayerContext.js';
import { HeroPlayButton } from '../../../studio/CatalogParts.js';
import { DiscIcon, PlayIcon } from '../../../studio/icons.js';
import { burnDisc } from '../../../utils/burn-disc.js';
import { PlaylistExperience } from '../course/PlaylistExperience.js';
import { describeTracks, type PlaylistUi } from '../playlist-helpers.js';
import type { PlaylistRoute } from '../playlist-routes.js';
import { playlistDetailKey } from '../PlaylistEditor.js';
import { SaveTracksSheet } from '../PlaylistParts.js';
import { RisingTitle } from '../ResultSection.js';
import { summarizeAiQueryDe } from '../smart-rule-utils.js';
import { addTake, currentTake, suggestChanges, type Talk } from './takes.js';
import { TalkPanel } from './TalkPanel.js';
import { useRebuild } from './use-rebuild.js';

function explainProblem(error: unknown): string {
  if (error instanceof SonoraApiClientError) {
    if (error.statusCode === 404 && error.message.includes('/refine')) {
      return 'Dein Server kann das noch nicht. Bring ihn auf Version 1.11, dann geht es hier weiter.';
    }
    return error.message;
  }
  return 'Die Verbindung ist abgebrochen. Versuch es noch einmal.';
}

/**
 * An einer Playlist im Gespräch weiterarbeiten. Links die Titel, die sich mit
 * jedem Satz umbauen, daneben das magische Auge und alle Fassungen.
 */
export function PlaylistTalk({
  talk,
  ui,
  savedAs,
  actions,
  onChange,
  onSaved,
}: {
  talk: Talk;
  ui: PlaylistUi;
  /** Eigene Playlist, in die die neue Fassung wieder hinein darf. */
  savedAs?: { id: string; name: string } | undefined;
  /** Steht über dem Titel. */
  actions?: ReactNode;
  onChange: (talk: Talk) => void;
  onSaved: (route: PlaylistRoute) => void;
}) {
  const player = usePlayer();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [isBusy, setIsBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [chooseOpen, setChooseOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const take = currentTake(talk);
  const tracks = take?.tracks ?? [];
  const capture = useRebuild(listRef, tracks);
  const statusQuery = useQuery({
    queryKey: ['ai-playlists', 'status'],
    queryFn: () => sonoraApi.getAiPlaylistsStatus(),
    refetchInterval: isBusy ? 900 : false,
  });
  if (!take) return null;

  const isFirst = take.id === talk.takes[0]?.id;
  const rules = isFirst ? talk.rules : undefined;
  const needsChoice = rules !== undefined || (savedAs && !isFirst);
  const facts = take.draft ? summarizeAiQueryDe(take.draft.query) : [];
  const added = new Set(take.addedIds);

  async function say(message: string): Promise<boolean> {
    if (!take) return false;
    setIsBusy(true);
    setProblem(null);
    window.setTimeout(() => {
      void statusQuery.refetch();
    }, 250);
    try {
      const result = await sonoraApi.refineAiPlaylist({
        message,
        trackIds: take.tracks.map(({ id }) => id),
        draft: take.draft,
      });
      if (!result.understood) {
        setProblem(result.reply);
        return false;
      }
      capture();
      onChange(
        addTake(talk, {
          said: message,
          reply: result.reply,
          tracks: result.tracks,
          addedIds: result.addedIds,
          draft: result.draft,
        }),
      );
      return true;
    } catch (error) {
      setProblem(explainProblem(error));
      return false;
    } finally {
      setIsBusy(false);
    }
  }

  async function saveInPlace() {
    if (!savedAs) return;
    setChooseOpen(false);
    try {
      const detail = await sonoraApi.replacePlaylistTracks(
        savedAs.id,
        tracks.map(({ id }) => id),
      );
      queryClient.setQueryData<PlaylistDetailResponse>(
        playlistDetailKey(savedAs.id),
        detail,
      );
      await queryClient.invalidateQueries({ queryKey: ['playlists'] });
      onSaved({ kind: 'playlist', id: savedAs.id });
    } catch {
      pushToast('Die Playlist konnte nicht gesichert werden', 'danger');
    }
  }

  async function saveAsRules() {
    if (!rules) return;
    setChooseOpen(false);
    try {
      const { smartPlaylist } = await sonoraApi.createSmartPlaylist({
        name: talk.title,
        description: talk.description,
        isPublic: false,
        rules,
      });
      await queryClient.invalidateQueries({ queryKey: ['smart-playlists'] });
      onSaved({ kind: 'auto', id: smartPlaylist.id });
    } catch {
      pushToast('Die Playlist konnte nicht gesichert werden', 'danger');
    }
  }

  return (
    <div className="tk">
      <section
        aria-label={talk.title}
        aria-busy={isBusy}
        data-busy={isBusy}
        className="tk-main"
      >
        {actions}
        <RisingTitle title={talk.title} />
        <p className="st-tabular mt-1 max-w-[70ch] text-[14px] leading-relaxed text-[var(--st-text-2)]">
          {tracks.length > 0
            ? [describeTracks(tracks), ...facts].join(' · ')
            : 'Nichts gefunden'}
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <HeroPlayButton
            label="Abspielen"
            icon={<PlayIcon size={19} />}
            disabled={tracks.length === 0}
            onClick={() => {
              player.playTrackList([...tracks], 0, ui.buildMeta(tracks));
            }}
          />
          <HeroPlayButton
            label="Sichern"
            tone="soft"
            icon={<PlusIcon className="h-[18px] w-[18px]" />}
            disabled={tracks.length === 0 || isBusy}
            onClick={() => {
              if (needsChoice) setChooseOpen(true);
              else setSaveOpen(true);
            }}
          />
          {burnDisc ? (
            <HeroPlayButton
              label="Auf CD brennen"
              tone="soft"
              icon={<DiscIcon size={19} />}
              disabled={tracks.length === 0 || isBusy}
              onClick={() => {
                burnDisc?.({ title: talk.title, subtitle: '', tracks });
              }}
            />
          ) : null}
        </div>
        <div ref={listRef} className="tk-list mt-6">
          <PlaylistExperience
            label={`Titel in ${talk.title}`}
            tracks={tracks}
            badges={tracks.map(({ id }) => (added.has(id) ? 'Neu' : null))}
            measure="energy"
            ui={ui}
          />
        </div>
      </section>

      <aside aria-label="Gespräch mit der KI" className="tk-side">
        <TalkPanel
          takes={talk.takes}
          currentId={take.id}
          suggestions={suggestChanges(
            tracks,
            talk.takes.map(({ said }) => said),
          )}
          phase={statusQuery.data?.wish?.phase ?? null}
          isBusy={isBusy}
          problem={problem}
          onSay={say}
          onPick={(id) => {
            setProblem(null);
            capture();
            onChange({ ...talk, currentId: id });
          }}
        />
      </aside>

      <Sheet
        open={chooseOpen}
        onClose={() => {
          setChooseOpen(false);
        }}
        title="Wie sichern?"
      >
        {savedAs && !isFirst ? (
          <SheetAction
            icon={<RefreshIcon className="h-5 w-5" />}
            label={`„${savedAs.name}“ ändern`}
            hint="Ersetzt die Titel durch diese Fassung"
            onClick={() => {
              void saveInPlace();
            }}
          />
        ) : null}
        <SheetAction
          icon={<QueueListIcon className="h-5 w-5" />}
          label={savedAs ? 'Als neue Playlist' : 'Genau diese Titel'}
          hint={
            savedAs ? 'Die alte bleibt, wie sie ist' : 'Bleibt, wie sie ist'
          }
          onClick={() => {
            setChooseOpen(false);
            setSaveOpen(true);
          }}
        />
        {rules ? (
          <SheetAction
            icon={<RefreshIcon className="h-5 w-5" />}
            label="Automatisch"
            hint="Neue Musik, die passt, kommt von allein dazu"
            onClick={() => {
              void saveAsRules();
            }}
          />
        ) : null}
      </Sheet>
      <SaveTracksSheet
        open={saveOpen}
        suggestedName={talk.title}
        description={talk.description}
        tracks={tracks}
        onClose={() => {
          setSaveOpen(false);
        }}
        onSaved={(id) => {
          onSaved({ kind: 'playlist', id });
        }}
      />
    </div>
  );
}
