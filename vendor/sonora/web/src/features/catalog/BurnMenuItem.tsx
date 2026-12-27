import type { Track } from '@sonora/core';
import { SheetAction } from '../../design-system/Sheet.js';
import { DiscIcon } from '../../studio/icons.js';
import { burnDisc } from '../../utils/burn-disc.js';

/** „Auf CD brennen“, nur dort, wo es ein Laufwerk geben kann. */
export function BurnMenuItem({
  title,
  subtitle = '',
  tracks,
  onOpened,
}: {
  title: string;
  subtitle?: string;
  tracks: readonly Track[];
  onOpened: () => void;
}) {
  if (!burnDisc || tracks.length === 0) return null;
  return (
    <SheetAction
      icon={<DiscIcon size={20} />}
      label="Auf CD brennen"
      hint="Mit Hülle zum Ausdrucken"
      onClick={() => {
        onOpened();
        burnDisc?.({ title, subtitle, tracks });
      }}
    />
  );
}
