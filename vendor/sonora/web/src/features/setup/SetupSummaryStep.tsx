import type { Library } from '@sonora/core';
import type { ReactNode } from 'react';
import {
  ChevronRightIcon,
  FolderIcon,
  LaptopIcon,
  SmartphoneIcon,
} from '../../components/StudioIcons.js';
import { Button, Disclosure } from '../../design-system/components.js';
import { SoundIcon, UserIcon } from '../../studio/icons.js';
import { AUDIO_QUALITY_PROFILES } from './QualityProfileStep.js';
import { RisingItem, StepFooter } from './SetupParts.js';

export interface SetupSummaryStepProps {
  brandName: string;
  adminUsername: string | null;
  libraries: Library[];
  defaultTranscodeFormat: 'opus' | 'mp3' | 'raw';
  defaultTranscodeBitrate: number;
  canInstallPwa: boolean;
  isFinishing: boolean;
  onInstallPwa: () => Promise<void>;
  onBack: () => void;
  onFinish: () => Promise<void>;
}

const INSTALL_HINTS: ReadonlyArray<{
  device: string;
  hint: string;
  phone: boolean;
}> = [
  {
    device: 'iPhone und iPad',
    hint: 'In Safari: Teilen, dann „Zum Home-Bildschirm“',
    phone: true,
  },
  {
    device: 'Android',
    hint: 'In Chrome: Menü, dann „App installieren“',
    phone: true,
  },
  {
    device: 'Mac und PC',
    hint: 'Installieren-Symbol in der Adressleiste',
    phone: false,
  },
];

export function SetupSummaryStep({
  brandName,
  adminUsername,
  libraries,
  defaultTranscodeFormat,
  defaultTranscodeBitrate,
  canInstallPwa,
  isFinishing,
  onInstallPwa,
  onBack,
  onFinish,
}: SetupSummaryStepProps) {
  const profile = AUDIO_QUALITY_PROFILES.find(
    (entry) => entry.id === defaultTranscodeFormat,
  );
  const rows: ReadonlyArray<{ label: string; value: string; icon: ReactNode }> =
    [
      {
        label: 'Konto',
        value: adminUsername ?? 'Angelegt',
        icon: <UserIcon className="h-5 w-5" />,
      },
      {
        label: 'Musik',
        value:
          libraries.length > 0
            ? libraries.map((library) => library.name).join(', ')
            : 'Noch kein Ordner. Du findest das später in der Verwaltung.',
        icon: <FolderIcon className="h-5 w-5" />,
      },
      {
        label: 'Klang',
        value: `${profile?.title ?? 'Original'}, bis ${defaultTranscodeBitrate.toLocaleString('de-DE')} kbps`,
        icon: <SoundIcon className="h-5 w-5" />,
      },
    ];

  return (
    <div className="space-y-5">
      <dl className="space-y-2.5">
        {rows.map((row, index) => (
          <RisingItem
            key={row.label}
            index={index + 1}
            className="flex items-center gap-4 rounded-[18px] bg-[var(--st-fill)] p-4"
          >
            <span
              aria-hidden="true"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--st-accent-soft)] text-[var(--st-accent)]"
            >
              {row.icon}
            </span>
            <div className="min-w-0">
              <dt className="text-[13px] text-[var(--st-text-2)]">
                {row.label}
              </dt>
              <dd className="break-words text-[16px] font-semibold">
                {row.value}
              </dd>
            </div>
          </RisingItem>
        ))}
      </dl>

      {canInstallPwa ? (
        <Button
          variant="secondary"
          fullWidth
          onClick={() => {
            void onInstallPwa();
          }}
        >
          Als App installieren
        </Button>
      ) : null}

      <Disclosure
        title="So kommt die App auf dein Gerät"
        summary="iPhone, Android, Mac und PC"
      >
        <ul className="space-y-3">
          {INSTALL_HINTS.map((entry) => (
            <li key={entry.device} className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="mt-0.5 text-[var(--st-text-2)]"
              >
                {entry.phone ? (
                  <SmartphoneIcon className="h-5 w-5" />
                ) : (
                  <LaptopIcon className="h-5 w-5" />
                )}
              </span>
              <span className="text-[15px]">
                <span className="block font-semibold">{entry.device}</span>
                <span className="text-[14px] text-[var(--st-text-2)]">
                  {entry.hint}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </Disclosure>

      <StepFooter onBack={onBack}>
        <Button
          disabled={isFinishing}
          onClick={() => {
            void onFinish();
          }}
        >
          {isFinishing ? 'Öffne…' : `${brandName} öffnen`}
          <ChevronRightIcon className="h-4 w-4 shrink-0" />
        </Button>
      </StepFooter>
    </div>
  );
}
