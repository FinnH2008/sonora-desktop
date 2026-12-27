import { motion } from 'motion/react';
import { useState } from 'react';
import { Sheet } from '../../../vendor/sonora/web/src/design-system/components.js';
import { SPRING } from '../../../vendor/sonora/web/src/studio/motion.js';
import { callDesktop } from '../../shared/desktop-client.js';
import type { Disc } from '../../shared/disc.js';
import { RoundButton } from './RoundButton.js';
import { SleeveBack, SleeveFront, SleeveLabel } from './Sleeve.js';
import { useDiscArt } from './useDiscArt.js';
import { shortDay } from './words.js';

function Pieces({ disc }: { disc: Disc }) {
  const art = useDiscArt(disc);
  const pieces = [
    { name: 'Vorn', width: 120, node: <SleeveFront plan={disc} art={art} /> },
    {
      name: 'Hinten',
      width: 138,
      node: (
        <SleeveBack plan={disc} art={art} date={shortDay(disc.burns.at(-1))} />
      ),
    },
    {
      name: 'Aufkleber',
      width: 118,
      node: <SleeveLabel plan={disc} art={art} />,
    },
  ];
  return (
    <div className="flex items-start gap-4 pb-6 pt-2">
      {pieces.map(({ name, width, node }, index) => (
        <motion.figure
          key={name}
          className="m-0 min-w-0"
          style={{ flex: `${String(width)} 1 0` }}
          initial={{ opacity: 0, y: 34, rotate: (index - 1) * 7 }}
          animate={{ opacity: 1, y: 0, rotate: 0 }}
          transition={{ ...SPRING.soft, delay: 0.08 + index * 0.07 }}
        >
          <div
            style={{
              aspectRatio: `${String(width)} / ${index === 0 ? '120' : '118'}`,
            }}
          >
            {node}
          </div>
          <figcaption className="mt-2 text-center text-[13.5px] text-[var(--st-text-2)]">
            {name}
          </figcaption>
        </motion.figure>
      ))}
    </div>
  );
}

/** Hülle und Aufkleber in Originalgröße drucken. */
export function PrintSheet({
  disc,
  onClose,
  onProblem,
}: {
  disc: Disc | null;
  onClose: () => void;
  onProblem: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const print = async (target: 'printer' | 'pdf') => {
    if (!disc) return;
    setBusy(true);
    try {
      await callDesktop('cds/print', { id: disc.id, target });
      onClose();
    } catch (error) {
      onProblem(
        error instanceof Error ? error.message : 'Das hat nicht geklappt.',
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet
      open={disc !== null}
      onClose={onClose}
      title="Hülle drucken"
      size="lg"
    >
      <p className="mb-4 max-w-[60ch] text-[15px] leading-relaxed text-[var(--st-text-2)]">
        Zwei Seiten A4 in Originalgröße, mit Linien zum Ausschneiden. Wähle im
        Druckfenster „Tatsächliche Größe“ oder 100 %.
      </p>
      {disc ? <Pieces disc={disc} /> : null}
      <div className="flex flex-wrap gap-2.5 pb-2">
        <RoundButton
          primary
          disabled={busy}
          onClick={() => {
            void print('printer');
          }}
        >
          Drucken
        </RoundButton>
        <RoundButton
          disabled={busy}
          onClick={() => {
            void print('pdf');
          }}
        >
          Als PDF sichern
        </RoundButton>
      </div>
    </Sheet>
  );
}
