import {
  areSoundsEqual,
  type SoundSettings,
  type UpnpRendererDevice,
} from '@sonora/core';
import { useEffect, useRef, useState } from 'react';
import { sonoraApi } from '../client.js';
import { createLatestValueSender } from '../features/remote/remote-actions.js';
import { useUpnpCast } from '../features/remote/UpnpCastContext.js';
import { createOwnSoundKeeper } from './speaker-link.js';

/** So lange gilt der eigene Griff mehr als eine ältere Meldung. */
const HOLD_MS = 2500;

/** Ein anderes Sonora hat Filter, ein Lautsprecher im Regal nicht. */
export function isSonoraApp(device: UpnpRendererDevice | null): boolean {
  return device?.profile === 'sonora-app';
}

/**
 * Spielt die Musik auf einem anderen Sonora, zeigt und stellt das Klang-Labor
 * dessen Filter. Der eigene kommt zurück, sobald die Musik wieder hier ist.
 */
export function useRemoteSound(
  sound: SoundSettings,
  apply: (sound: SoundSettings) => void,
): void {
  const { speaker, status, statusAtMs } = useUpnpCast();
  const remoteId = speaker && isSonoraApp(speaker) ? speaker.id : null;
  const soundRef = useRef(sound);
  soundRef.current = sound;
  const applyRef = useRef(apply);
  applyRef.current = apply;
  /** Stand drüben, `null` solange er noch nicht bekannt ist. */
  const thereRef = useRef<SoundSettings | null>(null);
  const holdUntilRef = useRef(0);
  const senderRef = useRef<{ push: (sound: SoundSettings) => void } | null>(
    null,
  );

  const [keepOwn] = useState(createOwnSoundKeeper);

  useEffect(() => {
    const back = keepOwn(remoteId, soundRef.current);
    if (back) applyRef.current(back);
  }, [keepOwn, remoteId]);

  useEffect(() => {
    if (!remoteId) return undefined;
    thereRef.current = null;
    holdUntilRef.current = 0;
    senderRef.current = createLatestValueSender<SoundSettings>(
      (next) =>
        sonoraApi.sendUpnpRendererCommand(remoteId, {
          command: 'sound',
          sound: next,
        }),
      () => {
        // Die nächste Meldung stellt den Klang wieder auf den Stand von drüben.
        holdUntilRef.current = 0;
      },
    );
    return () => {
      senderRef.current = null;
      thereRef.current = null;
    };
  }, [remoteId]);

  useEffect(() => {
    const there = status?.rendererId === remoteId ? status?.sound : null;
    if (!remoteId || !there || Date.now() < holdUntilRef.current) return;
    thereRef.current = there;
    if (!areSoundsEqual(there, soundRef.current)) applyRef.current(there);
  }, [remoteId, status, statusAtMs]);

  useEffect(() => {
    if (!thereRef.current || areSoundsEqual(sound, thereRef.current)) return;
    thereRef.current = sound;
    holdUntilRef.current = Date.now() + HOLD_MS;
    senderRef.current?.push(sound);
  }, [sound]);
}
