import './remote.css';
import { AnimatePresence, motion, type MotionStyle } from 'motion/react';
import { useEffect, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { usePlayer } from '../../player/PlayerContext.js';
import { CloseIcon } from '../../studio/icons.js';
import { SPRING } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { SpeakerBody } from './SpeakerBody.js';
import { SPEAKER_STYLES } from './speaker-styles.js';
import {
  readRemoteTrackId,
  usePlayingElsewhere,
} from './usePlayingElsewhere.js';

const STRIP_HEIGHT = 72;

/**
 * Spielt der PC, während es hier still ist, fährt er oben aus der Leiste
 * heraus. Ein Tipp, und dieses Gerät steuert ihn.
 */
export function ElsewhereStrip() {
  const player = usePlayer();
  const [hiddenId, setHiddenId] = useState<string | null>(null);
  const [isJoining, setIsJoining] = useState(false);
  const found = usePlayingElsewhere(
    !player.isPlaying && player.speaker === null,
  );
  const foundId = found?.device.id ?? null;
  // Ausgeblendet bleibt er, bis dort einmal Ruhe war.
  useEffect(() => {
    if (foundId === null && player.speaker === null && !player.isPlaying) {
      setHiddenId(null);
    }
  }, [foundId, player.isPlaying, player.speaker]);
  const shown = found && foundId !== hiddenId ? found : null;

  return (
    <AnimatePresence initial={false}>
      {shown ? (
        <motion.div
          key={shown.device.id}
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: STRIP_HEIGHT, opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={SPRING.soft}
          className="rm-else relative overflow-hidden"
          style={
            {
              '--rm-light': SPEAKER_STYLES['sonora-app'].light,
            } as MotionStyle
          }
        >
          <span aria-hidden="true" className="rm-else__glow" />
          <div
            className="relative flex items-center"
            style={{ height: STRIP_HEIGHT }}
          >
            <button
              type="button"
              disabled={isJoining}
              aria-label={`${shown.device.friendlyName} fernsteuern, dort läuft ${shown.status.currentTitle ?? 'Musik'}`}
              onClick={() => {
                triggerHapticFeedback(12);
                setIsJoining(true);
                void player.playOn(shown.device).finally(() => {
                  setIsJoining(false);
                });
              }}
              className="st-focus group flex h-full min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-2xl pl-3 text-left"
            >
              <motion.span
                aria-hidden="true"
                initial={{ y: 34, scale: 0.6, rotate: -6 }}
                animate={{
                  y: 0,
                  scale: isJoining ? 1.12 : 1,
                  rotate: 0,
                }}
                transition={SPRING.bouncy}
                className="block w-[66px] shrink-0"
              >
                <SpeakerBody
                  profile="sonora-app"
                  isPlaying
                  coverSrc={coverOf(shown.status)}
                  className="w-full"
                />
              </motion.span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12px] font-semibold text-[var(--st-accent)]">
                  {`Läuft auf ${shown.device.friendlyName}`}
                </span>
                <span className="relative block overflow-hidden">
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.span
                      key={shown.status.currentUri ?? shown.status.currentTitle}
                      initial={{ y: 16, opacity: 0 }}
                      animate={{ y: 0, opacity: 1 }}
                      exit={{ y: -16, opacity: 0 }}
                      transition={SPRING.soft}
                      className="block"
                    >
                      <span className="block truncate text-[14px] font-semibold text-[var(--st-text)]">
                        {shown.status.currentTitle ?? 'Musik'}
                      </span>
                      <span className="block truncate text-[12px] text-[var(--st-text-2)]">
                        {shown.status.radioStationId
                          ? 'Live-Radio'
                          : (shown.status.currentArtist ?? '')}
                      </span>
                    </motion.span>
                  </AnimatePresence>
                </span>
              </span>
              <span className="rm-else__take shrink-0">
                {isJoining ? 'Verbinde' : 'Steuern'}
              </span>
            </button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.8, rotate: 90 }}
              transition={SPRING.snappy}
              aria-label="Hinweis ausblenden"
              onClick={() => {
                setHiddenId(shown.device.id);
              }}
              className="st-focus flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--st-text-2)]"
            >
              <CloseIcon size={18} />
            </motion.button>
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

function coverOf(status: Parameters<typeof readRemoteTrackId>[0]) {
  const trackId = readRemoteTrackId(status);
  return trackId ? sonoraApi.getCoverUrl(trackId, '128') : null;
}
