import './remote.css';
import type { UpnpRendererDevice, UpnpRendererProfile } from '@sonora/core';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  type CSSProperties,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { sonoraApi } from '../../client.js';
import { RefreshIcon } from '../../components/StudioIcons.js';
import { Button, Cover, Disclosure } from '../../design-system/components.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { describeStation, stationTint } from '../radio/radio-helpers.js';
import {
  AddressForm,
  describeSpeaker,
  ScanNote,
  SpeakerControls,
  VolumeRing,
} from './SpeakerParts.js';
import { resolveCastCoverUrl } from './cast-cover.js';
import { SpeakerBody } from './SpeakerBody.js';
import {
  readStyleChoices,
  SPEAKER_STYLE_LIST,
  SPEAKER_STYLES,
  writeStyleChoices,
} from './speaker-styles.js';
import { type PendingCastTarget, useUpnpCast } from './UpnpCastContext.js';
import { type Sendable, useSendable } from './useSendable.js';

/** Zum Ausprobieren, solange kein Gerät da ist. */
const PREVIEW_ID = 'preview';

interface CoverFlight {
  id: number;
  src: string | null;
  from: { x: number; y: number };
  to: { x: number; y: number };
}

/** Fernbedienung: Das gewählte Gerät steht im Raum, der Rest liegt darunter. */
export function RemoteView({ isAdmin }: { isAdmin: boolean }) {
  const remote = useUpnpCast();
  const { activeRenderer, renderers, watch } = remote;
  const sendable = useSendable();
  const reduceMotion = useReducedMotion() ?? false;
  const [choices, setChoices] = useState(readStyleChoices);
  const [previewVolume, setPreviewVolume] = useState(38);
  const [flight, setFlight] = useState<CoverFlight | null>(null);
  const roomRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => watch(), [watch]);

  const styleOf = useCallback(
    (device: UpnpRendererDevice | null): UpnpRendererProfile =>
      choices[device?.id ?? PREVIEW_ID] ??
      device?.profile ??
      'devialet-phantom',
    [choices],
  );
  const profile = styleOf(activeRenderer);
  const style = SPEAKER_STYLES[profile];

  const choose = (next: UpnpRendererProfile | null) => {
    const key = activeRenderer?.id ?? PREVIEW_ID;
    const rest = Object.fromEntries(
      Object.entries(choices).filter(([id]) => id !== key),
    );
    const updated = next ? { ...rest, [key]: next } : rest;
    setChoices(updated);
    writeStyleChoices(updated);
    triggerHapticFeedback(8);
    roomRef.current?.scrollIntoView({
      behavior: reduceMotion ? 'auto' : 'smooth',
      block: 'center',
    });
  };

  const send = (
    target: PendingCastTarget,
    source: Element,
    coverSrc: string | null,
  ) => {
    triggerHapticFeedback(12);
    const body = bodyRef.current;
    if (body && !reduceMotion) {
      const from = source.getBoundingClientRect();
      const to = body.getBoundingClientRect();
      setFlight({
        id: Date.now(),
        src: coverSrc,
        from: { x: from.left + 34, y: from.top + from.height / 2 },
        to: {
          x: to.left + to.width / 2,
          y: Math.max(-60, to.top + to.height / 2),
        },
      });
    }
    void remote.cast(target);
  };

  return (
    <div className="space-y-10">
      <h1 className="sr-only">Fernbedienung</h1>
      <SpeakerRoom
        roomRef={roomRef}
        bodyRef={bodyRef}
        profile={profile}
        sendable={sendable}
        previewVolume={previewVolume}
        onPreviewVolume={setPreviewVolume}
        onSend={send}
      />

      <section aria-labelledby="remote-devices">
        <div className="flex items-center justify-between gap-3">
          <h2 id="remote-devices" className="st-display text-[24px] font-bold">
            Lautsprecher
          </h2>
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
        </div>
        <ScanNote className="mt-2 text-[var(--st-text-2)]" />
        <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <AnimatePresence initial={false}>
            {renderers.map((device, index) => (
              <motion.li
                key={device.id}
                layout
                initial={{ opacity: 0, scale: 0.7, y: 40 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.8 }}
                transition={{
                  ...SPRING.bouncy,
                  delay: staggerDelay(index, 0.09),
                }}
              >
                <DeviceCard
                  device={device}
                  profile={styleOf(device)}
                  isActive={device.id === activeRenderer?.id}
                  onSelect={() => {
                    remote.selectRenderer(device.id);
                  }}
                />
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
        {isAdmin ? (
          <div className="mt-4">
            <Disclosure title="Lautsprecher per Adresse hinzufügen">
              <AddressForm />
            </Disclosure>
          </div>
        ) : null}
      </section>

      {activeRenderer ? (
        <StationShelf deviceName={activeRenderer.friendlyName} onSend={send} />
      ) : null}

      <section aria-labelledby="remote-look">
        <h2 id="remote-look" className="st-display text-[24px] font-bold">
          Aussehen
        </h2>
        <div
          role="group"
          aria-labelledby="remote-look"
          className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-7"
        >
          {SPEAKER_STYLE_LIST.map((item) => {
            const isChosen = item.profile === profile;
            return (
              <motion.button
                key={item.profile}
                type="button"
                aria-pressed={isChosen}
                onClick={() => {
                  choose(item.profile);
                }}
                whileTap={{ scale: 0.92 }}
                transition={SPRING.bouncy}
                className="st-focus relative flex cursor-pointer flex-col items-center gap-2 rounded-3xl px-2 pb-3 pt-4 text-[14px] font-medium"
              >
                {isChosen ? (
                  <motion.span
                    layoutId="remote-look-chosen"
                    aria-hidden="true"
                    transition={SPRING.snappy}
                    className="absolute inset-0 rounded-3xl"
                    style={{
                      background: `color-mix(in srgb, ${item.light} 26%, var(--st-raised))`,
                    }}
                  />
                ) : null}
                <SpeakerBody
                  profile={item.profile}
                  isPlaying={isChosen}
                  className="relative w-[78%] max-w-[96px]"
                />
                <span className="relative">{item.name}</span>
              </motion.button>
            );
          })}
        </div>
        {activeRenderer && choices[activeRenderer.id] ? (
          <div className="mt-4">
            <Button
              variant="secondary"
              onClick={() => {
                choose(null);
              }}
            >
              Passend zum Gerät wählen
            </Button>
          </div>
        ) : null}
      </section>

      {flight ? (
        <motion.span
          key={flight.id}
          aria-hidden="true"
          initial={{
            x: flight.from.x - 30,
            y: flight.from.y - 30,
            scale: 0.8,
            opacity: 1,
          }}
          animate={{
            x: flight.to.x - 30,
            y: [
              flight.from.y - 30,
              Math.min(flight.from.y, flight.to.y) - 80,
              flight.to.y - 30,
            ],
            scale: [0.8, 1.5, 0.15],
            rotate: [0, -12, 10],
            opacity: [1, 1, 0.3],
          }}
          transition={{ duration: 0.8, ease: [0.4, 0, 0.3, 1] }}
          onAnimationComplete={() => {
            setFlight(null);
          }}
          className="pointer-events-none fixed left-0 top-0 z-[72] block h-[60px] w-[60px] overflow-hidden rounded-xl"
          style={{ background: style.light }}
        >
          {flight.src ? (
            <img
              src={flight.src}
              alt=""
              className="h-full w-full object-cover"
            />
          ) : null}
        </motion.span>
      ) : null}
    </div>
  );
}

function SpeakerRoom({
  roomRef,
  bodyRef,
  profile,
  sendable,
  previewVolume,
  onPreviewVolume,
  onSend,
}: {
  roomRef: RefObject<HTMLElement | null>;
  bodyRef: RefObject<HTMLDivElement | null>;
  profile: UpnpRendererProfile;
  sendable: Sendable | null;
  previewVolume: number;
  onPreviewVolume: (volume: number) => void;
  onSend: (
    target: PendingCastTarget,
    source: Element,
    coverSrc: string | null,
  ) => void;
}) {
  const remote = useUpnpCast();
  const { activeRenderer: device, status, isScanning } = remote;
  const style = SPEAKER_STYLES[profile];
  const isPlaying = status?.transportState === 'PLAYING';
  const isMuted = status?.muted ?? false;
  const volume = device ? (status?.volume ?? 0) : previewVolume;
  const hasMusic =
    status !== null &&
    (status.transportState === 'PLAYING' ||
      status.transportState === 'PAUSED_PLAYBACK' ||
      status.transportState === 'TRANSITIONING');
  const isSounding = isPlaying && !isMuted && volume > 0;

  return (
    <section
      ref={roomRef}
      aria-label={device ? device.friendlyName : 'Kein Lautsprecher'}
      data-remote-profile={profile}
      className="rm-room"
      style={
        {
          '--rm-light': style.light,
          '--rm-wall': style.wall,
          '--rm-floor': style.floor,
          '--rm-loud': String(0.15 + (volume / 100) * 0.6),
        } as CSSProperties
      }
    >
      <AnimatePresence initial={false}>
        <motion.div
          key={profile}
          aria-hidden="true"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.6 }}
          className="absolute inset-0 -z-10"
        >
          <div
            style={
              {
                '--rm-light': `color-mix(in srgb, ${style.light} ${isSounding ? '44%' : '20%'}, transparent)`,
                '--rm-wall': style.wall,
                '--rm-floor': style.floor,
              } as CSSProperties
            }
          >
            <div className="rm-room__wall" />
            <div className="rm-room__floor" />
            {isScanning ? <div className="rm-sweep" /> : null}
          </div>
        </motion.div>
      </AnimatePresence>

      <div className="grid gap-4 px-5 pb-6 pt-5 sm:px-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-center lg:gap-8 lg:py-10">
        <div className="relative">
          <div
            aria-hidden="true"
            className={`rm-waves ${isSounding ? 'rm-waves--on' : ''}`}
          >
            {[0, 1, 2, 3].map((index) => (
              <span
                key={index}
                style={{ animationDelay: `${String(index * -0.65)}s` }}
              />
            ))}
          </div>
          <VolumeRing
            label={
              device
                ? `Lautstärke von ${device.friendlyName}`
                : 'Lautstärke zum Ausprobieren'
            }
            volume={volume}
            isMuted={isMuted}
            disabled={device !== null && !device.supportsVolume}
            onChange={(next) => {
              if (device) {
                void remote.sendCommand({ command: 'volume', volume: next });
              } else {
                onPreviewVolume(next);
              }
            }}
          >
            <div ref={bodyRef}>
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.div
                  key={`${device?.id ?? 'none'}-${profile}`}
                  initial={{ x: 160, opacity: 0, rotate: 6, scale: 0.8 }}
                  animate={{ x: 0, opacity: 1, rotate: 0, scale: 1 }}
                  exit={{ x: -160, opacity: 0, rotate: -6, scale: 0.8 }}
                  transition={SPRING.glide}
                >
                  <SpeakerBody
                    profile={profile}
                    isPlaying={isSounding}
                    volume={volume}
                    coverSrc={
                      hasMusic
                        ? resolveCastCoverUrl(status.currentArtUrl)
                        : (sendable?.coverSrc ?? null)
                    }
                    className="w-full"
                  />
                </motion.div>
              </AnimatePresence>
            </div>
          </VolumeRing>
        </div>

        <div className="min-w-0 space-y-4">
          <p className="truncate text-[17px] font-semibold">
            {device ? device.friendlyName : 'Fernbedienung'}
          </p>
          <div className="min-w-0 overflow-hidden" aria-live="polite">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={
                  device
                    ? hasMusic
                      ? (status.currentTitle ?? 'music')
                      : 'ready'
                    : 'none'
                }
                initial={{ y: 24, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: -20, opacity: 0, transition: { duration: 0.16 } }}
                transition={SPRING.soft}
              >
                <p className="st-display line-clamp-2 text-[30px] font-bold leading-[1.08]">
                  {!device
                    ? isScanning || !remote.isReady
                      ? 'Wer spielt mit?'
                      : 'Noch kein Lautsprecher'
                    : hasMusic
                      ? (status.currentTitle ?? 'Unbekannter Titel')
                      : 'Bereit für Musik'}
                </p>
                <p className="mt-1 text-[16px] text-[#f4f4f2]/75">
                  {!device
                    ? 'Schalte einen Netzwerklautsprecher oder Receiver ein und suche danach.'
                    : hasMusic
                      ? [
                          status.currentArtist,
                          status.queueIndex !== null && status.queueLength > 1
                            ? `Titel ${String(status.queueIndex + 1)} von ${String(status.queueLength)}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(', ')
                      : 'Schick etwas hin, es spielt sofort los.'}
                </p>
              </motion.div>
            </AnimatePresence>
          </div>

          {device && hasMusic ? (
            <SpeakerControls
              device={device}
              status={status}
              statusAtMs={remote.statusAtMs}
              onCommand={(command) => {
                void remote.sendCommand(command);
              }}
            />
          ) : null}

          {device &&
          sendable &&
          !(isPlaying && status.currentTitle === sendable.title) ? (
            <motion.button
              type="button"
              disabled={remote.isBusy}
              onClick={(event) => {
                onSend(sendable.target, event.currentTarget, sendable.coverSrc);
              }}
              whileTap={{ scale: 0.97 }}
              transition={SPRING.bouncy}
              className="rm-send"
            >
              <Cover
                title={sendable.title}
                src={sendable.coverSrc}
                size="sm"
                className="h-11 w-11 rounded-xl"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold">
                  {`„${sendable.title}“ hier spielen`}
                </span>
                <span className="block truncate text-[13px] opacity-75">
                  {sendable.hint}
                </span>
              </span>
            </motion.button>
          ) : null}

          {!device ? (
            <motion.button
              type="button"
              disabled={isScanning}
              onClick={() => {
                void remote.discoverRenderers();
              }}
              whileTap={{ scale: 0.95 }}
              transition={SPRING.bouncy}
              className="rm-send !w-auto !px-7 !py-3 font-semibold"
              style={{ background: style.light, color: '#0b0b0e' }}
            >
              {isScanning ? 'Sucht im Heimnetz' : 'Lautsprecher suchen'}
            </motion.button>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function DeviceCard({
  device,
  profile,
  isActive,
  onSelect,
}: {
  device: UpnpRendererDevice;
  profile: UpnpRendererProfile;
  isActive: boolean;
  onSelect: () => void;
}) {
  const { status } = useUpnpCast();
  const style = SPEAKER_STYLES[profile];
  const isPlaying = isActive && status?.transportState === 'PLAYING';
  return (
    <motion.button
      type="button"
      aria-pressed={isActive}
      onClick={() => {
        triggerHapticFeedback(8);
        onSelect();
      }}
      whileTap={{ scale: 0.96 }}
      transition={SPRING.bouncy}
      className="st-focus flex min-h-[92px] w-full cursor-pointer items-center gap-4 rounded-3xl p-3 pr-5 text-left"
      style={{
        background: isActive
          ? `color-mix(in srgb, ${style.light} 24%, var(--st-raised))`
          : 'var(--st-raised)',
        transition: 'background-color 400ms ease',
      }}
    >
      <SpeakerBody
        profile={profile}
        isPlaying={isPlaying}
        className="w-[72px] shrink-0"
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[17px] font-semibold">
          {device.friendlyName}
        </span>
        <span className="block truncate text-[14px] text-[var(--st-text-2)]">
          {describeSpeaker(status, isActive)}
        </span>
      </span>
    </motion.button>
  );
}

/** Radiosender, die direkt auf dem Gerät starten. */
function StationShelf({
  deviceName,
  onSend,
}: {
  deviceName: string;
  onSend: (
    target: PendingCastTarget,
    source: Element,
    coverSrc: string | null,
  ) => void;
}) {
  const { isBusy } = useUpnpCast();
  const stationsQuery = useQuery({
    queryKey: ['radio', 'stations', 'remote'],
    queryFn: () => sonoraApi.listRadioStations(),
  });
  const stations = stationsQuery.data?.items ?? [];
  if (stations.length === 0) return null;
  return (
    <section aria-labelledby="remote-stations">
      <h2 id="remote-stations" className="st-display text-[24px] font-bold">
        {`Radio auf ${deviceName}`}
      </h2>
      <ul className="-mx-4 mt-3 flex snap-x gap-3 overflow-x-auto px-4 pb-2">
        {stations.map((station) => (
          <li key={station.id} className="snap-start">
            <motion.button
              type="button"
              disabled={isBusy}
              onClick={(event) => {
                onSend(
                  {
                    kind: 'radio',
                    stationId: station.id,
                    label: station.name,
                  },
                  event.currentTarget,
                  null,
                );
              }}
              whileTap={{ scale: 0.95 }}
              transition={SPRING.bouncy}
              className="st-focus flex h-[104px] w-[168px] cursor-pointer flex-col justify-end rounded-3xl p-4 text-left disabled:opacity-60"
              style={{
                background: `linear-gradient(150deg, ${stationTint(station.name)}, color-mix(in srgb, ${stationTint(station.name)} 45%, #0b0b0e))`,
                color: '#ffffff',
              }}
            >
              <span className="line-clamp-2 text-[16px] font-bold leading-tight">
                {station.name}
              </span>
              <span className="truncate text-[13px] opacity-85">
                {describeStation(station)}
              </span>
            </motion.button>
          </li>
        ))}
      </ul>
    </section>
  );
}
