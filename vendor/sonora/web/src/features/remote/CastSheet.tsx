import { SheetAction } from '../../design-system/Sheet.js';
import './remote.css';
import type { UpnpRendererDevice } from '@sonora/core';
import { AnimatePresence, motion } from 'motion/react';
import { type CSSProperties, useState } from 'react';
import { AirPlayAudioIcon, RefreshIcon } from '../../components/StudioIcons.js';
import {
  Button,
  Cover,
  Disclosure,
  Sheet,
  Slider,
} from '../../design-system/components.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import {
  AddressForm,
  describeSpeaker,
  ScanNote,
  SpeakerControls,
} from './SpeakerParts.js';
import { SpeakerBody } from './SpeakerBody.js';
import { readStyleChoices, SPEAKER_STYLES } from './speaker-styles.js';
import { useUpnpCast } from './UpnpCastContext.js';
import { useSendable } from './useSendable.js';
import { isStandalone } from '../../utils/app-features.js';

/** Blatt zum Schicken von Musik an einen Lautsprecher. Tippen genügt. */
export function CastSheet({
  isAdmin,
  onOpenRemote,
}: {
  isAdmin: boolean;
  onOpenRemote: () => void;
}) {
  const remote = useUpnpCast();
  const { isDrawerOpen, closeCastDrawer } = remote;
  return (
    <Sheet
      open={isDrawerOpen}
      onClose={closeCastDrawer}
      title="Auf Lautsprecher spielen"
    >
      <CastPanel
        isAdmin={isAdmin}
        onOpenRemote={() => {
          closeCastDrawer();
          onOpenRemote();
        }}
      />
    </Sheet>
  );
}

function CastPanel({
  isAdmin,
  onOpenRemote,
}: {
  isAdmin: boolean;
  onOpenRemote: () => void;
}) {
  const remote = useUpnpCast();
  const { activeRenderer, pendingTarget, renderers, status } = remote;
  const sendable = useSendable();
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [choices] = useState(readStyleChoices);
  const target = pendingTarget ?? sendable?.target ?? null;
  const isOwnMusic = !pendingTarget || pendingTarget.label === sendable?.title;
  const isInUse =
    status !== null &&
    status.transportState !== 'STOPPED' &&
    status.transportState !== 'NO_MEDIA_PRESENT' &&
    status.transportState !== 'UNKNOWN';
  const styleOf = (device: UpnpRendererDevice) =>
    choices[device.id] ?? device.profile;

  async function pick(device: UpnpRendererDevice) {
    triggerHapticFeedback(10);
    if (!target) {
      remote.selectRenderer(device.id);
      return;
    }
    setSendingId(device.id);
    await remote.cast(target, device.id);
    setSendingId(null);
  }

  return (
    <div className="space-y-6">
      {target ? (
        <div className="flex items-center gap-4">
          <Cover
            title={target.label}
            src={isOwnMusic ? (sendable?.coverSrc ?? null) : null}
            size="sm"
            className="h-16 w-16 rounded-2xl"
          />
          <div className="min-w-0">
            <p className="st-display truncate text-[20px] font-bold">
              {target.label}
            </p>
            <p className="truncate text-[14px] text-[var(--st-text-2)]">
              {isOwnMusic
                ? sendable?.hint
                : target.kind === 'queue'
                  ? `${String(target.trackIds.length)} Titel`
                  : null}
            </p>
          </div>
        </div>
      ) : (
        <p className="text-[15px] text-[var(--st-text-2)]">
          Im Player liegt gerade nichts. Du kannst trotzdem einen Lautsprecher
          wählen.
        </p>
      )}

      <div>
        <ul>
          <AnimatePresence initial={false}>
            {renderers.map((device, index) => {
              const isActive = device.id === activeRenderer?.id;
              const profile = styleOf(device);
              const isSending = sendingId === device.id;
              return (
                <motion.li
                  key={device.id}
                  layout
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ ...SPRING.soft, delay: staggerDelay(index) }}
                >
                  <motion.button
                    type="button"
                    disabled={sendingId !== null}
                    aria-label={
                      target
                        ? `Auf ${device.friendlyName} spielen`
                        : `${device.friendlyName} wählen`
                    }
                    onClick={() => {
                      void pick(device);
                    }}
                    animate={{ scale: isSending ? 0.96 : 1 }}
                    whileTap={{ scale: 0.97 }}
                    transition={SPRING.snappy}
                    className="st-focus flex min-h-[76px] w-full cursor-pointer items-center gap-4 rounded-2xl px-2 text-left hover:bg-[var(--st-fill)] disabled:cursor-default"
                  >
                    <SpeakerBody
                      profile={profile}
                      isPlaying={
                        isSending ||
                        (isActive && status?.transportState === 'PLAYING')
                      }
                      className="w-[60px] shrink-0"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[16px] font-semibold">
                        {device.friendlyName}
                      </span>
                      <span className="block truncate text-[14px] text-[var(--st-text-2)]">
                        {isSending
                          ? 'Musik ist unterwegs'
                          : describeSpeaker(status, isActive)}
                      </span>
                    </span>
                  </motion.button>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
        <div className="mt-3 flex items-center gap-4">
          <Button
            variant="secondary"
            disabled={remote.isScanning}
            onClick={() => {
              void remote.discoverRenderers();
            }}
          >
            <RefreshIcon
              className={`h-4 w-4 ${remote.isScanning ? 'animate-spin motion-reduce:animate-none' : ''}`}
            />
            {remote.isScanning ? 'Sucht' : 'Suchen'}
          </Button>
          <ScanNote className="min-w-0 flex-1 text-[var(--st-text-2)]" />
        </div>
      </div>

      <AnimatePresence initial={false}>
        {activeRenderer && isInUse ? (
          <motion.section
            key={activeRenderer.id}
            aria-label={`Bedienung ${activeRenderer.friendlyName}`}
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={SPRING.soft}
            className="overflow-hidden"
          >
            <div
              className="space-y-3 rounded-3xl p-4"
              style={
                {
                  '--rm-light': SPEAKER_STYLES[styleOf(activeRenderer)].light,
                  background:
                    'color-mix(in srgb, var(--rm-light) 16%, var(--st-raised))',
                } as CSSProperties
              }
            >
              <SpeakerControls
                device={activeRenderer}
                status={status}
                statusAtMs={remote.statusAtMs}
                align="center"
                onCommand={(command) => {
                  void remote.sendCommand(command);
                }}
              />
              {activeRenderer.supportsVolume ? (
                <Slider
                  label={`Lautstärke von ${activeRenderer.friendlyName}`}
                  value={status.volume ?? 0}
                  min={0}
                  max={100}
                  onChange={(volume) => {
                    void remote.sendCommand({
                      command: 'volume',
                      volume: Math.round(volume),
                    });
                  }}
                />
              ) : null}
            </div>
          </motion.section>
        ) : null}
      </AnimatePresence>

      <Button variant="secondary" fullWidth onClick={onOpenRemote}>
        Zur Fernbedienung
      </Button>
      {isAdmin ? (
        <Disclosure title="Lautsprecher per Adresse hinzufügen">
          <AddressForm />
        </Disclosure>
      ) : null}
    </div>
  );
}

/** Menüzeile, die das Blatt mit fester Musik öffnet. */
export function CastMenuItem({
  trackIds,
  label,
  onOpened,
}: {
  trackIds: string[];
  label: string;
  onOpened: () => void;
}) {
  const { openCastDrawer } = useUpnpCast();
  if (isStandalone()) return null;
  return (
    <SheetAction
      icon={<AirPlayAudioIcon className="h-5 w-5" />}
      label="Auf Lautsprecher spielen"
      onClick={() => {
        onOpened();
        openCastDrawer({ kind: 'queue', trackIds, startIndex: 0, label });
      }}
    />
  );
}
