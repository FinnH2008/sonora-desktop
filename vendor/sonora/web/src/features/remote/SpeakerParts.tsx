import type {
  UpnpCommandRequest,
  UpnpRendererDevice,
  UpnpRendererStatus,
} from '@sonora/core';
import { motion } from 'motion/react';
import {
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import { PlayPauseIcon } from '../../components/MotionPrimitives.js';
import { Button, Input } from '../../design-system/components.js';
import { formatDurationSeconds } from '../../design-system/theme.js';
import {
  NextIcon,
  PreviousIcon,
  StopIcon,
  VolumeIcon,
} from '../../studio/icons.js';
import { SPRING } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { useUpnpCast } from './UpnpCastContext.js';
import {
  dragVolume,
  ringPath,
  ringPoint,
  volumeFromOffset,
} from './volume-ring.js';

const BOX = 340;
const CENTER = BOX / 2;
const RADIUS = 156;
const ARC = ringPath(CENTER, RADIUS);

export function describeSpeaker(
  status: UpnpRendererStatus | null,
  isActive: boolean,
): string {
  if (!isActive || !status) return 'Bereit';
  switch (status.transportState) {
    case 'PLAYING':
      return status.currentTitle
        ? `Spielt „${status.currentTitle}“`
        : 'Spielt gerade';
    case 'PAUSED_PLAYBACK':
      return 'Pausiert';
    case 'TRANSITIONING':
      return 'Lädt';
    default:
      return 'Bereit';
  }
}

/** Laufende Position zwischen zwei Meldungen des Geräts. */
export function useSpeakerClock(
  status: UpnpRendererStatus | null,
  statusAtMs: number,
): number {
  const [now, setNow] = useState(() => Date.now());
  const isPlaying = status?.transportState === 'PLAYING';
  useEffect(() => {
    setNow(Date.now());
    if (!isPlaying) return undefined;
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 500);
    return () => {
      window.clearInterval(timer);
    };
  }, [isPlaying, statusAtMs]);
  if (!status) return 0;
  const elapsed = isPlaying ? Math.max(0, now - statusAtMs) / 1000 : 0;
  const position = status.positionSec + elapsed;
  return status.durationSec > 0
    ? Math.min(status.durationSec, position)
    : position;
}

/** Lautstärke als Ring um das Gerät: ziehen, tippen oder Pfeiltasten. */
export function VolumeRing({
  label,
  volume,
  isMuted,
  disabled = false,
  onChange,
  children,
}: {
  label: string;
  volume: number;
  isMuted: boolean;
  disabled?: boolean;
  onChange: (volume: number) => void;
  children: ReactNode;
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const lastRef = useRef(volume);
  const [isDragging, setIsDragging] = useState(false);
  const knob = ringPoint(volume, CENTER, RADIUS);

  const at = (event: ReactPointerEvent) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return volume;
    return volumeFromOffset(
      event.clientX - rect.left - rect.width / 2,
      event.clientY - rect.top - rect.height / 2,
    );
  };
  const push = (next: number) => {
    if (next === lastRef.current) return;
    if (Math.floor(next / 10) !== Math.floor(lastRef.current / 10)) {
      triggerHapticFeedback(5);
    }
    lastRef.current = next;
    onChange(next);
  };

  return (
    <div className="rm-dial">
      <input
        type="range"
        aria-label={label}
        aria-valuetext={isMuted ? 'Stumm' : `${String(volume)} Prozent`}
        min={0}
        max={100}
        step={2}
        disabled={disabled}
        value={volume}
        onChange={(event) => {
          push(Number(event.target.value));
        }}
        className="sr-only"
      />
      <svg
        ref={svgRef}
        viewBox={`0 0 ${String(BOX)} ${String(BOX)}`}
        aria-hidden="true"
        className="rm-dial__ring"
      >
        <path
          d={ARC}
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.16}
          strokeWidth={isDragging ? 12 : 7}
          strokeLinecap="round"
          style={{ transition: 'stroke-width 180ms ease' }}
        />
        <path
          d={ARC}
          fill="none"
          stroke="var(--rm-light)"
          strokeOpacity={isMuted ? 0.35 : 1}
          strokeWidth={isDragging ? 12 : 7}
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray={`${String(Math.max(0.01, volume))} 200`}
          style={{ transition: 'stroke-width 180ms ease' }}
        />
        {disabled ? null : (
          <circle
            className="rm-dial__knob"
            cx={knob.x}
            cy={knob.y}
            r={isDragging ? 15 : 11}
            fill="#ffffff"
            style={{ transition: 'r 180ms ease' }}
          />
        )}
        {disabled ? null : (
          <path
            d={ARC}
            data-testid="volume-ring"
            className="rm-dial__hit"
            fill="none"
            stroke="transparent"
            strokeWidth={52}
            strokeLinecap="round"
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              setIsDragging(true);
              lastRef.current = volume;
              push(at(event));
            }}
            onPointerMove={(event) => {
              if (isDragging) push(dragVolume(lastRef.current, at(event)));
            }}
            onPointerUp={() => {
              setIsDragging(false);
            }}
            onPointerCancel={() => {
              setIsDragging(false);
            }}
          />
        )}
      </svg>
      <div className="rm-dial__body">{children}</div>
      <motion.p
        aria-hidden="true"
        initial={false}
        animate={{ scale: isDragging ? 1.35 : 1 }}
        transition={SPRING.bouncy}
        className="st-display st-tabular pointer-events-none absolute inset-x-0 bottom-[3%] text-center text-[30px] font-bold"
      >
        {isMuted ? 'Stumm' : volume}
      </motion.p>
    </div>
  );
}

/** Fortschritt und Tasten, für Raum und Sende-Blatt gleich. */
export function SpeakerControls({
  device,
  status,
  statusAtMs,
  onCommand,
  align = 'start',
}: {
  device: UpnpRendererDevice;
  status: UpnpRendererStatus;
  statusAtMs: number;
  onCommand: (command: UpnpCommandRequest) => void;
  align?: 'start' | 'center';
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const clock = useSpeakerClock(status, statusAtMs);
  const isPlaying = status.transportState === 'PLAYING';
  const duration = status.durationSec;
  const shown = Math.min(draft ?? clock, duration);
  const canSeek = device.supportsSeek && duration > 0;
  const hasQueue = status.queueLength > 1;
  const isMuted = status.muted ?? false;
  const commit = () => {
    if (draft === null) return;
    onCommand({ command: 'seek', positionSec: Math.round(draft) });
    setDraft(null);
  };
  return (
    <div className="space-y-2">
      {duration > 0 ? (
        <div>
          <div className="rm-track">
            <div className="rm-track__rail">
              <div
                className="rm-track__fill"
                style={{
                  transform: `scaleX(${(shown / duration).toFixed(4)})`,
                  transition:
                    draft === null ? 'transform 500ms linear' : 'none',
                }}
              />
            </div>
            <input
              type="range"
              aria-label="Position im Titel"
              aria-valuetext={`${formatDurationSeconds(shown)} von ${formatDurationSeconds(duration)}`}
              min={0}
              max={duration}
              step={1}
              disabled={!canSeek}
              value={Math.round(shown)}
              onChange={(event) => {
                setDraft(Number(event.target.value));
              }}
              onPointerUp={commit}
              onKeyUp={commit}
              onBlur={commit}
            />
          </div>
          <div className="st-tabular flex justify-between text-[13px] opacity-75">
            <span>{formatDurationSeconds(shown)}</span>
            <span>{formatDurationSeconds(duration)}</span>
          </div>
        </div>
      ) : null}
      <div
        className={`flex items-center gap-2 ${align === 'center' ? 'justify-center' : '-ml-1'}`}
      >
        <Key
          label="Stopp"
          onClick={() => {
            onCommand({ command: 'stop' });
          }}
        >
          <StopIcon size={22} />
        </Key>
        <Key
          label="Vorheriger Titel"
          disabled={!hasQueue}
          onClick={() => {
            onCommand({ command: 'previous' });
          }}
        >
          <PreviousIcon size={26} />
        </Key>
        <motion.button
          type="button"
          aria-label={isPlaying ? 'Pause' : 'Weiterspielen'}
          onClick={() => {
            onCommand({ command: isPlaying ? 'pause' : 'play' });
          }}
          whileTap={{ scale: 0.9 }}
          animate={{ borderRadius: isPlaying ? 22 : 34 }}
          transition={SPRING.bouncy}
          className="rm-key rm-key--main"
        >
          <PlayPauseIcon isPlaying={isPlaying} className="h-7 w-7" />
        </motion.button>
        <Key
          label="Nächster Titel"
          disabled={!hasQueue}
          onClick={() => {
            onCommand({ command: 'next' });
          }}
        >
          <NextIcon size={26} />
        </Key>
        {device.supportsMute ? (
          <Key
            label={isMuted ? 'Ton an' : 'Ton aus'}
            onClick={() => {
              onCommand({ command: 'mute', muted: !isMuted });
            }}
          >
            <VolumeIcon size={24} level={isMuted ? 0 : (status.volume ?? 50)} />
          </Key>
        ) : null}
      </div>
    </div>
  );
}

function Key({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <motion.button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      whileTap={{ scale: 0.84 }}
      transition={SPRING.bouncy}
      className="rm-key"
    >
      {children}
    </motion.button>
  );
}

/** Suchergebnis in Worten, direkt bei der Liste. */
export function ScanNote({ className = '' }: { className?: string }) {
  const { isScanning, scanOutcome, renderers } = useUpnpCast();
  const text = isScanning
    ? 'Ich höre mich im Heimnetz um.'
    : scanOutcome === 'found'
      ? renderers.length === 1
        ? 'Ein Lautsprecher gefunden.'
        : `${String(renderers.length)} Lautsprecher gefunden.`
      : scanOutcome === 'none'
        ? 'Kein Lautsprecher hat sich gemeldet. Ist er an und im selben WLAN wie Sonora?'
        : null;
  return (
    <p role="status" className={`text-[15px] ${className}`.trim()}>
      {text}
    </p>
  );
}

/** Für Geräte, die die Suche nicht sieht, etwa hinter Docker oder einem VLAN. */
export function AddressForm({ onAdded }: { onAdded?: () => void }) {
  const { isBusy, registerRenderer } = useUpnpCast();
  const [address, setAddress] = useState('');
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        const url = address.trim();
        if (!url) return;
        void registerRenderer(url).then((isAdded) => {
          if (!isAdded) return;
          setAddress('');
          onAdded?.();
        });
      }}
    >
      <Input
        label="Adresse der Gerätebeschreibung"
        type="url"
        inputMode="url"
        placeholder="http://192.168.178.40:49152/description.xml"
        hint="Hilft, wenn die Suche das Gerät nicht sieht, zum Beispiel aus Docker heraus."
        value={address}
        onChange={(event) => {
          setAddress(event.target.value);
        }}
      />
      <Button type="submit" disabled={isBusy || !address.trim()}>
        Verbinden
      </Button>
    </form>
  );
}
