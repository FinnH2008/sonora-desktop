import { motion } from 'motion/react';
import { type CSSProperties, useEffect, useMemo, useRef } from 'react';
import { SPRING } from '../../../studio/motion.js';
import { buildSkyline, emberColor } from '../course/course-model.js';
import { useCourseData } from '../course/use-course-data.js';
import { silhouette, type Take } from './takes.js';

const BARS = 22;

/** Der Verlauf einer Fassung im Kleinen. */
function Silhouette({ take }: { take: Take }) {
  const { course } = useCourseData(take.tracks);
  const bars = useMemo(
    () =>
      silhouette(
        buildSkyline(course.stops, 'energy')?.heights ??
          course.stops.map(() => null),
        BARS,
      ),
    [course],
  );
  return (
    <span aria-hidden="true" className="tk-shape">
      {bars.map((height, index) => (
        <span
          key={index}
          style={
            {
              '--tk-height': (0.16 + height * 0.84).toFixed(3),
              '--tk-color': emberColor(height),
              '--tk-delay': `${String(index * 16)}ms`,
            } as CSSProperties
          }
        />
      ))}
    </span>
  );
}

/** Alle Fassungen. Ein Tipp holt jede zurück. */
export function TakeStrip({
  takes,
  currentId,
  isBusy,
  onPick,
}: {
  takes: readonly Take[];
  currentId: number;
  isBusy: boolean;
  onPick: (id: number) => void;
}) {
  const ref = useRef<HTMLOListElement | null>(null);
  useEffect(() => {
    const strip = ref.current;
    const item = strip?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!strip || !item) return;
    // Nur den Streifen rollen, nicht die Seite.
    strip.scrollTo({
      top: item.offsetTop - strip.clientHeight / 2,
      left: item.offsetLeft - strip.clientWidth / 2,
      behavior: 'smooth',
    });
  }, [currentId]);

  return (
    <ol ref={ref} aria-label="Fassungen" className="tk-takes">
      {takes.map((take, index) => (
        <motion.li
          key={take.id}
          initial={{ opacity: 0, scale: 0.86 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={SPRING.bouncy}
        >
          <button
            type="button"
            aria-current={take.id === currentId}
            disabled={isBusy}
            onClick={() => {
              onPick(take.id);
            }}
            className="tk-take"
          >
            <span className="tk-take__name">Take {index + 1}</span>
            <span className="tk-take__said">{take.said}</span>
            <Silhouette take={take} />
          </button>
        </motion.li>
      ))}
    </ol>
  );
}
