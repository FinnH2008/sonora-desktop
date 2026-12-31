import { useState } from 'react';
import type { PublicUserDto } from '../../client.js';
import {
  TabPanelTransition,
  type TransitionDirection,
} from '../../components/MotionPrimitives.js';
import { LibrarySegments } from '../../studio/LibrarySegments.js';
import { isStandalone } from '../../utils/app-features.js';
import { AiPanel } from './AiPanel.js';
import { BackupPanel } from './BackupPanel.js';
import { DevicesPanel } from './DevicesPanel.js';
import { LogPanel } from './LogPanel.js';
import { MusicPanel } from './MusicPanel.js';
import { PeoplePanel } from './PeoplePanel.js';
import { ServicesPanel } from './ServicesPanel.js';
import { SettingsPanel } from './SettingsPanel.js';

const SECTIONS = [
  { id: 'music', label: 'Musik' },
  { id: 'people', label: 'Personen' },
  { id: 'devices', label: 'Geräte & Apps' },
  { id: 'services', label: 'Dienste' },
  { id: 'ai', label: 'KI' },
  { id: 'settings', label: 'Einstellungen' },
  { id: 'backup', label: 'Sicherung' },
  { id: 'log', label: 'Protokoll' },
] as const;

type AdminSection = (typeof SECTIONS)[number]['id'];

const SHOWN_SECTIONS = SECTIONS.filter(
  ({ id }) => id !== 'people' || !isStandalone(),
);

const indexOf = (id: AdminSection) =>
  SECTIONS.findIndex((section) => section.id === id);

/** Verwaltung des Servers, nur für Administratoren. */
export function AdminView({
  user,
  startAt = null,
}: {
  user: PublicUserDto;
  /** Bereich aus der Adresse. */
  startAt?: string | null;
}) {
  const [section, setSection] = useState<AdminSection>(
    () => SHOWN_SECTIONS.find(({ id }) => id === startAt)?.id ?? 'music',
  );
  const [direction, setDirection] = useState<TransitionDirection>('none');
  return (
    <div>
      <h1 className="sr-only">Verwaltung</h1>
      <LibrarySegments
        ariaLabel="Bereiche der Verwaltung"
        segments={SHOWN_SECTIONS}
        activeId={section}
        onSelect={(next) => {
          setDirection(indexOf(next) > indexOf(section) ? 'forward' : 'back');
          setSection(next);
        }}
      />
      <TabPanelTransition activeKey={section} direction={direction}>
        {section === 'music' ? (
          <MusicPanel />
        ) : section === 'people' ? (
          <PeoplePanel selfId={user.id} />
        ) : section === 'devices' ? (
          <DevicesPanel />
        ) : section === 'services' ? (
          <ServicesPanel
            onOpenAi={() => {
              setDirection('forward');
              setSection('ai');
            }}
          />
        ) : section === 'ai' ? (
          <AiPanel />
        ) : section === 'settings' ? (
          <SettingsPanel />
        ) : section === 'backup' ? (
          <BackupPanel />
        ) : (
          <LogPanel />
        )}
      </TabPanelTransition>
    </div>
  );
}
