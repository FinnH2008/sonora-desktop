import { useState } from 'react';
import { type AcoustIdMatchDto, sonoraApi } from '../client.js';
import { Button, useToast } from '../design-system/components.js';

/** Vorschläge, die AcoustID zum Klang der Datei kennt. */
export function SoundMatch({
  trackId,
  onPick,
}: {
  trackId: string;
  onPick: (match: AcoustIdMatchDto) => void;
}) {
  const { pushToast } = useToast();
  const [busy, setBusy] = useState(false);
  const [matches, setMatches] = useState<AcoustIdMatchDto[] | null>(null);

  const search = async () => {
    setBusy(true);
    try {
      setMatches((await sonoraApi.recognizeTrack(trackId)).matches);
    } catch (error) {
      pushToast(
        error instanceof Error ? error.message : 'Das hat nicht geklappt',
        'danger',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <Button
        variant="secondary"
        disabled={busy}
        onClick={() => {
          void search();
        }}
      >
        {busy ? 'Hört hin …' : 'Am Klang erkennen'}
      </Button>
      {matches?.length === 0 ? (
        <p role="status" className="text-[14px] text-[var(--st-text-2)]">
          Diesen Klang kennt AcoustID nicht.
        </p>
      ) : null}
      {matches?.length ? (
        <ul className="space-y-1">
          {matches.map((match) => (
            <li key={match.recordingMbid}>
              <button
                type="button"
                onClick={() => {
                  onPick(match);
                  setMatches(null);
                }}
                className="st-focus flex min-h-[52px] w-full cursor-pointer items-center justify-between gap-3 rounded-2xl px-3 py-2 text-left hover:bg-[var(--st-fill)]"
              >
                <span className="min-w-0">
                  <span className="block truncate font-semibold">
                    {match.title}
                  </span>
                  <span className="block truncate text-[13px] text-[var(--st-text-2)]">
                    {[match.artists.join(', '), match.album]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <span className="shrink-0 text-[13px] text-[var(--st-text-2)]">
                  {Math.round(match.score * 100)} %
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
