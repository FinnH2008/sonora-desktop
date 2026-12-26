import type { FreeAudiobook, PodcastSuggestion } from '@sonora/core';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { Input, SegmentedControl } from '../../../design-system/components.js';
import { SPRING, staggerDelay } from '../../../studio/motion.js';
import { bookKey, SPOKEN_KEY, spokenApi } from '../api.js';
import { roughDuration } from '../format.js';
import { Loading, PageTitle, Section, Trouble } from '../PageParts.js';
import { goTo, type SearchTab } from '../route.js';
import { SpokenCover } from '../SpokenCover.js';

const TYPING_PAUSE_MS = 400;
const FRESH_MS = 10 * 60_000;
const LANGUAGE_KEY = 'sonora:kopfkino-language';
type Language = 'de' | 'en';

/** Die Wörter überstehen den Weg zu einem Treffer und zurück. */
const lastWords: Record<SearchTab, string> = { podcasts: '', books: '' };

function useSettled(value: string): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(value);
    }, TYPING_PAUSE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [value]);
  return settled;
}

const isFeedAddress = (words: string) => /^https?:\/\/\S+\.\S+/i.test(words);

export function SearchPage({ tab }: { tab: SearchTab }) {
  return (
    <>
      <PageTitle>Stöbern</PageTitle>
      <div className="pt-4">
        <SegmentedControl
          ariaLabel="Was suchst du?"
          value={tab}
          onChange={(next) => {
            goTo({ page: 'search', tab: next }, { isReplacing: true });
          }}
          options={[
            { value: 'podcasts', label: 'Podcasts' },
            { value: 'books', label: 'Freie Hörbücher' },
          ]}
        />
      </div>
      {tab === 'podcasts' ? <PodcastSearch /> : <BookSearch />}
    </>
  );
}

function PodcastSearch() {
  const [words, setWords] = useState(lastWords.podcasts);
  const settled = useSettled(words.trim());
  const isAddress = isFeedAddress(settled);
  const queryClient = useQueryClient();
  const results = useQuery({
    queryKey: [SPOKEN_KEY, 'podcast-search', settled],
    queryFn: ({ signal }) => spokenApi.searchPodcasts(settled, signal),
    enabled: !isAddress,
    staleTime: FRESH_MS,
    placeholderData: keepPreviousData,
  });
  const open = useMutation({
    mutationFn: spokenApi.openPodcast,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [SPOKEN_KEY, 'home'] });
    },
  });
  const openAndShow = (body: Parameters<typeof spokenApi.openPodcast>[0]) => {
    open.mutate(body, {
      // Hier statt oben: Wer inzwischen weitergegangen ist, bleibt, wo er ist.
      onSuccess: ({ podcast }) => {
        goTo({ page: 'podcast', id: podcast.id });
      },
    });
  };
  const openSuggestion = ({ directoryId, feedUrl }: PodcastSuggestion) => {
    openAndShow(feedUrl ? { feedUrl, directoryId } : { directoryId });
  };
  const items = results.data?.items ?? [];
  return (
    <>
      <div className="pt-4">
        <Input
          label="Podcasts durchsuchen"
          hideLabel
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          placeholder="Name, Thema oder Feed-Adresse"
          value={words}
          onChange={(event) => {
            setWords(event.target.value);
            lastWords.podcasts = event.target.value;
          }}
        />
      </div>
      {isAddress ? (
        <div className="kk-empty">
          <p className="kk-serif text-[22px]">Das ist eine Adresse.</p>
          <button
            type="button"
            className="kk-cta st-focus"
            disabled={open.isPending}
            onClick={() => {
              openAndShow({ feedUrl: settled });
            }}
          >
            {open.isPending ? 'Wird geholt …' : 'Diesen Podcast öffnen'}
          </button>
          {open.isError ? (
            <p role="alert" className="kk-trouble">
              {open.error.message}
            </p>
          ) : null}
        </div>
      ) : (
        <Section title={settled ? 'Gefunden' : 'Gerade beliebt'}>
          {results.isPending ? <Loading rows={5} /> : null}
          {results.isError ? (
            <Trouble
              error={results.error}
              onRetry={() => {
                void results.refetch();
              }}
            />
          ) : null}
          {results.data && items.length === 0 ? (
            <p className="py-3 text-[15px] text-[var(--st-text-2)]">
              Dazu gibt es nichts. Versuch es mit weniger Wörtern oder der
              Adresse des Feeds.
            </p>
          ) : null}
          <ol
            className="transition-opacity"
            style={{ opacity: results.isPlaceholderData ? 0.5 : 1 }}
          >
            {items.map((item, index) => (
              <ResultRow
                key={item.directoryId}
                index={index}
                rank={settled ? undefined : index + 1}
                title={item.title}
                byline={item.author}
                cover={item.coverUrl}
                isSquare
                isBusy={
                  open.isPending &&
                  open.variables.directoryId === item.directoryId
                }
                trouble={
                  open.isError &&
                  open.variables.directoryId === item.directoryId
                    ? open.error.message
                    : undefined
                }
                onClick={() => {
                  if (!open.isPending) openSuggestion(item);
                }}
              />
            ))}
          </ol>
        </Section>
      )}
    </>
  );
}

function loadLanguage(): Language {
  try {
    return localStorage.getItem(LANGUAGE_KEY) === 'en' ? 'en' : 'de';
  } catch {
    return 'de';
  }
}

function BookSearch() {
  const [words, setWords] = useState(lastWords.books);
  const [language, setLanguage] = useState(loadLanguage);
  const settled = useSettled(words.trim());
  const queryClient = useQueryClient();
  const results = useQuery({
    queryKey: [SPOKEN_KEY, 'book-search', language, settled],
    queryFn: ({ signal }) =>
      spokenApi.searchBooks({ q: settled, language }, signal),
    staleTime: FRESH_MS,
    placeholderData: keepPreviousData,
  });
  const open = useMutation({
    mutationFn: ({ identifier }: FreeAudiobook) =>
      spokenApi.openBook(identifier),
    onSuccess: (data) => {
      queryClient.setQueryData(bookKey(data.book.id), data);
    },
  });
  const items = results.data?.items ?? [];
  return (
    <>
      <div className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-center">
        <div className="min-w-0 sm:flex-1">
          <Input
            label="Freie Hörbücher durchsuchen"
            hideLabel
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            placeholder="Titel, Autorin oder Autor"
            value={words}
            onChange={(event) => {
              setWords(event.target.value);
              lastWords.books = event.target.value;
            }}
          />
        </div>
        <div className="self-start">
          <SegmentedControl
            ariaLabel="Sprache"
            size="sm"
            value={language}
            onChange={(next) => {
              setLanguage(next);
              try {
                localStorage.setItem(LANGUAGE_KEY, next);
              } catch {
                // Dann gilt es nur bis zum nächsten Start.
              }
            }}
            options={[
              { value: 'de', label: 'Deutsch' },
              { value: 'en', label: 'Englisch' },
            ]}
          />
        </div>
      </div>
      <Section title={settled ? 'Gefunden' : 'Oft gehört'}>
        {results.isPending ? <Loading rows={5} /> : null}
        {results.isError ? (
          <Trouble
            error={results.error}
            onRetry={() => {
              void results.refetch();
            }}
          />
        ) : null}
        {results.data && items.length === 0 ? (
          <p className="py-3 text-[15px] text-[var(--st-text-2)]">
            Dazu gibt es kein freies Hörbuch. Frei sind vor allem ältere Werke,
            zum Beispiel von Kafka, Fontane oder den Brüdern Grimm.
          </p>
        ) : null}
        <ol
          className="transition-opacity"
          style={{ opacity: results.isPlaceholderData ? 0.5 : 1 }}
        >
          {items.map((item, index) => (
            <ResultRow
              key={item.identifier}
              index={index}
              title={item.title}
              byline={[
                item.author,
                item.durationSec ? roughDuration(item.durationSec) : null,
              ]
                .filter(Boolean)
                .join(' · ')}
              cover={item.coverUrl}
              isBusy={
                open.isPending && open.variables.identifier === item.identifier
              }
              trouble={
                open.isError && open.variables.identifier === item.identifier
                  ? open.error.message
                  : undefined
              }
              onClick={() => {
                if (open.isPending) return;
                open.mutate(item, {
                  onSuccess: ({ book }) => {
                    goTo({ page: 'book', id: book.id });
                  },
                });
              }}
            />
          ))}
        </ol>
      </Section>
      <p className="kk-note">
        Die Aufnahmen stammen von LibriVox, eingelesen von Freiwilligen und
        kostenlos. In den USA sind die Werke frei. In Deutschland sind sie es
        erst 70 Jahre nach dem Tod der Autorin oder des Autors, bei manchen
        Titeln lohnt also ein kurzer Blick.
      </p>
    </>
  );
}

function ResultRow({
  index,
  rank,
  title,
  byline,
  cover,
  isSquare = false,
  isBusy,
  trouble,
  onClick,
}: {
  index: number;
  rank?: number | undefined;
  title: string;
  byline: string | null;
  cover: string | null;
  isSquare?: boolean;
  isBusy: boolean;
  /** Warum es sich gerade nicht öffnen lässt. */
  trouble: string | undefined;
  onClick: () => void;
}) {
  return (
    <motion.li
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING.soft, delay: staggerDelay(index, 0.025) }}
    >
      <button
        type="button"
        className="kk-result st-focus"
        aria-busy={isBusy}
        onClick={onClick}
      >
        {rank ? (
          <span aria-hidden="true" className="kk-result__rank">
            {rank}
          </span>
        ) : null}
        <SpokenCover
          src={cover ? spokenApi.artUrl(cover) : null}
          title={title}
          isSquare={isSquare}
        />
        <span className="min-w-0 flex-1">
          <span className="kk-row__title">{title}</span>
          {trouble ? (
            <span role="alert" className="kk-trouble">
              {trouble}
            </span>
          ) : byline ? (
            <span className="mt-0.5 block truncate text-[14px] text-[var(--st-text-2)]">
              {byline}
            </span>
          ) : null}
        </span>
        {isBusy ? <span aria-hidden="true" className="kk-spin" /> : null}
      </button>
    </motion.li>
  );
}
