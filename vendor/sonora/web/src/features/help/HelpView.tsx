import { motion } from 'motion/react';
import { useState } from 'react';
import {
  Disclosure,
  EmptyState,
  Input,
} from '../../design-system/components.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { isDesktopApp, isStandalone } from '../../utils/app-features.js';
import { filterHelp, type HelpTopic } from './help-content.js';

/** Bis zu so vielen Treffern stehen die Antworten gleich offen. */
const OPEN_UP_TO = 2;

function Topic({ topic, isOpen }: { topic: HelpTopic; isOpen: boolean }) {
  return (
    <Disclosure title={topic.title} defaultOpen={isOpen}>
      {topic.paragraphs.map((paragraph) => (
        <p
          key={paragraph}
          className="max-w-[62ch] break-words text-[15px] leading-relaxed text-[var(--st-text-2)]"
        >
          {paragraph}
        </p>
      ))}
      {topic.links?.map((link) => (
        <a
          key={link.href}
          href={link.href}
          target="_blank"
          rel="noreferrer"
          className="st-focus flex min-h-11 items-center gap-2 rounded-lg text-[15px] font-semibold underline underline-offset-4"
        >
          {link.label}
          <span aria-hidden="true">↗</span>
        </a>
      ))}
    </Disclosure>
  );
}

/** Hilfe: kurze Erklärungen zur App, durchsuchbar und nach Themen geordnet. */
export function HelpView() {
  const [query, setQuery] = useState('');
  const groups = filterHelp(query, {
    isDesktop: isDesktopApp(),
    isStandalone: isStandalone(),
  });
  const hits = groups.reduce((sum, group) => sum + group.topics.length, 0);
  const isOpen = query.trim() !== '' && hits <= OPEN_UP_TO;

  return (
    <div className="space-y-8 pb-10">
      <header className="space-y-4">
        <div>
          <h1 className="sn-title-lg">Hilfe</h1>
          <p className="mt-1 text-[15px] text-[var(--st-text-2)]">
            Hier steht, wie Sonora funktioniert. Tippe auf ein Thema.
          </p>
        </div>
        <Input
          type="search"
          label="Hilfe durchsuchen"
          hideLabel
          placeholder="Hilfe durchsuchen"
          autoComplete="off"
          enterKeyHint="search"
          wrapperClassName="max-w-xl"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
        />
        <p className="sr-only" role="status">
          {query.trim() === '' ? '' : `Treffer: ${String(hits)}`}
        </p>
      </header>

      {groups.length === 0 ? (
        <EmptyState
          title="Dazu steht hier nichts"
          description="Versuche ein anderes Wort."
          action={{
            label: 'Suche leeren',
            onClick: () => {
              setQuery('');
            },
          }}
        />
      ) : (
        groups.map((group, index) => (
          <motion.section
            key={group.id}
            aria-labelledby={`help-${group.id}`}
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...SPRING.soft, delay: staggerDelay(index) }}
            className="grid gap-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-12"
          >
            <h2
              id={`help-${group.id}`}
              className="st-display text-[22px] font-bold leading-tight lg:pt-4"
            >
              {group.title}
            </h2>
            <div className="min-w-0">
              {group.topics.map((topic) => (
                <Topic
                  key={`${topic.id}-${String(isOpen)}`}
                  topic={topic}
                  isOpen={isOpen}
                />
              ))}
            </div>
          </motion.section>
        ))
      )}
    </div>
  );
}
