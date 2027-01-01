import { motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { SPRING } from '../../vendor/sonora/web/src/studio/motion.js';
import { type ServerJob, readServerJob } from './server-job.js';

const BUSY_MS = 2_000;
const IDLE_MS = 5_000;

/** Fragt nach, was der Server gerade tut. Ohne Anmeldung bleibt es still. */
export function useServerJob(isReachable: boolean): ServerJob | null {
  const [job, setJob] = useState<ServerJob | null>(null);
  useEffect(() => {
    if (!isReachable) return;
    let timer = 0;
    let isGone = false;
    const look = async () => {
      let next: ServerJob | null = null;
      try {
        const response = await fetch('/api/v1/library/ingest-status');
        if (response.ok) next = readServerJob(await response.json());
      } catch {
        // Kein Server, kein Auftrag.
      }
      if (isGone) return;
      setJob(next);
      timer = window.setTimeout(() => void look(), next ? BUSY_MS : IDLE_MS);
    };
    void look();
    return () => {
      isGone = true;
      window.clearTimeout(timer);
      setJob(null);
    };
  }, [isReachable]);
  return job;
}

/** Der laufende Auftrag neben dem Titel: eine kleine Spule, die sich dreht. */
export function JobChip({
  job,
  onOpen,
}: {
  job: ServerJob;
  onOpen: () => void;
}) {
  const percent =
    job.share === null ? null : Math.floor(Math.min(1, job.share) * 100);
  return (
    <motion.button
      type="button"
      layout
      className="sh-job"
      aria-label={
        percent === null ? job.label : `${job.label}, ${String(percent)} %`
      }
      initial={{ opacity: 0, scale: 0.6, x: 24 }}
      animate={{ opacity: 1, scale: 1, x: 0 }}
      exit={{ opacity: 0, scale: 0.6, x: 24 }}
      transition={SPRING.bouncy}
      onClick={onOpen}
    >
      <span aria-hidden="true" className="sh-job__reel" />
      <span className="sh-job__label">{job.label}</span>
      {percent === null ? null : (
        <span className="sh-job__percent st-tabular">{percent} %</span>
      )}
      <span
        aria-hidden="true"
        className={`sh-job__line ${percent === null ? 'sh-job__line--open' : ''}`}
        style={percent === null ? undefined : { width: `${String(percent)}%` }}
      />
    </motion.button>
  );
}
