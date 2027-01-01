import './collections.css';
import { useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { useState } from 'react';
import { sonoraApi } from '../../client.js';
import { useToast } from '../../design-system/toast.js';
import { SPRING } from '../../studio/motion.js';
import { openIdeas } from './collection-helpers.js';

/** Zeigt in Bewegung, was eine Sammlung ist: Verschiedenes in einer Mappe. */
export function CollectionStory() {
  return (
    <div className="cl-story">
      <div aria-hidden="true" className="cl-story__stage">
        <span className="cl-story__back" />
        <span className="cl-story__thing cl-story__thing--album">Album</span>
        <span className="cl-story__thing cl-story__thing--artist">
          Künstler
        </span>
        <span className="cl-story__thing cl-story__thing--track">♪ Titel</span>
        <span className="cl-story__front">Deine Mappe</span>
      </div>
      <p>
        Eine Sammlung ist eine Mappe für alles, was zusammengehört: ganze Alben,
        Künstler und einzelne Titel. Eine Playlist ist dagegen eine Reihe von
        Titeln zum Durchhören.
      </p>
    </div>
  );
}

/** Fertige Vorschläge, die ein Tipp anlegt. */
export function CollectionIdeas({
  taken,
  onCreated,
}: {
  taken: ReadonlySet<string>;
  onCreated: (collectionId: string) => void;
}) {
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const open = openIdeas(taken);
  if (open.length === 0) return null;

  async function create(name: string, description: string) {
    setBusy(true);
    try {
      const { collection } = await sonoraApi.createCollection({
        name,
        description,
        isPublic: true,
      });
      await queryClient.invalidateQueries({ queryKey: ['collections'] });
      onCreated(collection.id);
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : 'Die Sammlung konnte nicht angelegt werden',
        'danger',
      );
      setBusy(false);
    }
  }

  return (
    <section aria-label="Vorschläge" className="cl-ideas">
      {open.map((idea, index) => (
        <motion.button
          key={idea.name}
          type="button"
          className="cl-idea st-focus"
          style={{ ['--cl-color' as string]: idea.color }}
          disabled={busy}
          initial={{ opacity: 0, y: 24, rotate: -3 }}
          animate={{ opacity: 1, y: 0, rotate: 0 }}
          transition={{ ...SPRING.bouncy, delay: index * 0.07 }}
          whileHover={{ y: -4, rotate: index % 2 ? 1.2 : -1.2 }}
          whileTap={{ scale: 0.95 }}
          onClick={() => {
            void create(idea.name, idea.description);
          }}
        >
          <strong>{idea.name}</strong>
          <span>{idea.description}</span>
        </motion.button>
      ))}
    </section>
  );
}
