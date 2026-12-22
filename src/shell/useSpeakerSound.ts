import { motionValue } from 'motion/react';
import { useEffect } from 'react';
import type { DesktopState } from '../shared/state.js';
import workletUrl from './capture.worklet.js?url&no-inline';

/** So laut ist es gerade, 0 bis 1; bewegt die Membranen auf der Bühne. */
export const soundLevel = motionValue(0);

const SAMPLE_RATE = 44_100;
/** Hängt der Hauptprozess, ist alter Ton nichts mehr wert. */
const MAX_WAITING = 12;
const RESTART_AFTER_MS = 1000;

interface Block {
  buffer: ArrayBuffer;
  level: number;
}

async function send(route: string, body: BodyInit): Promise<void> {
  await fetch(`/__desktop/speakers/${route}`, { method: 'POST', body });
}

/** Nimmt den Ton des eigenen Fensters auf und gibt ihn Block für Block weiter. */
async function capture(onEnd: () => void): Promise<() => void> {
  const media = await navigator.mediaDevices.getDisplayMedia({
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 2,
    },
    video: false,
  });
  const context = new AudioContext({ sampleRate: SAMPLE_RATE });
  await context.audioWorklet.addModule(workletUrl);
  const source = context.createMediaStreamSource(media);
  const node = new AudioWorkletNode(context, 'sonora-capture', {
    numberOfOutputs: 0,
    channelCount: 2,
    channelCountMode: 'explicit',
  });
  let waiting = 0;
  let line = Promise.resolve();
  node.port.onmessage = ({ data }: MessageEvent<Block>) => {
    soundLevel.set(Math.min(1, data.level * 3.2));
    if (waiting >= MAX_WAITING) return;
    waiting += 1;
    // Nacheinander, damit kein Block den anderen überholt.
    line = line
      .then(() => send('audio', data.buffer))
      .catch(() => undefined)
      .then(() => {
        waiting -= 1;
      });
  };
  source.connect(node);
  media.getAudioTracks()[0]?.addEventListener('ended', onEnd);
  return () => {
    node.port.onmessage = null;
    source.disconnect();
    for (const track of media.getTracks()) track.stop();
    void context.close();
    soundLevel.set(0);
  };
}

/** Lautsprecher mit Anzeige wollen JPEG, die Cover sind oft WebP. */
async function sendArtwork(url: string): Promise<void> {
  const response = await fetch(url);
  if (!response.ok) return;
  const image = await createImageBitmap(await response.blob());
  const edge = Math.min(600, Math.max(image.width, image.height));
  const scale = edge / Math.max(image.width, image.height);
  const canvas = new OffscreenCanvas(
    Math.round(image.width * scale),
    Math.round(image.height * scale),
  );
  canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  await send(
    'artwork',
    await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.86 }),
  );
}

/** Schickt Ton und Cover an die AirPlay-Lautsprecher, solange einer an ist. */
export function useSpeakerSound(state: DesktopState | null): void {
  const isActive = state?.speakers.active ?? false;
  const cover = state?.player.cover ?? null;
  const title = state?.player.title ?? null;

  useEffect(() => {
    if (!isActive) return;
    let stop: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    const again = () => {
      stop?.();
      stop = null;
      if (!cancelled) timer = setTimeout(start, RESTART_AFTER_MS);
    };
    const start = () => {
      capture(again).then((end) => {
        if (cancelled) end();
        else stop = end;
      }, again);
    };
    start();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      stop?.();
    };
  }, [isActive]);

  useEffect(() => {
    if (!isActive || !cover || !title) return;
    void sendArtwork(cover).catch(() => undefined);
  }, [isActive, cover, title]);
}
