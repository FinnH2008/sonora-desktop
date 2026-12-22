import { useEffect } from 'react';
import { usePlayer } from '../player/PlayerContext.js';
import { useAudioPulse } from './audio-pulse.js';
import { mixHex, resolveFilterWorld } from './filter-worlds.js';
import { StudioAura } from './StudioAura.js';

/**
 * Verbindet Player und Oberfläche: Cover-Farben und aktive Filterwelt
 * mischen sich zur Aura, das Audiosignal lässt sie atmen.
 */
export function StudioBackdrop() {
  const player = usePlayer();
  const world = resolveFilterWorld(
    player.activePreset.presetId,
    player.isEffectBypassed,
  );
  const hasCover =
    Boolean(player.currentItem) && player.coverPalette.fromCanvas;
  const worldWeight = world.presetId === 'off' ? 0.15 : 0.75;
  const colorA = hasCover
    ? mixHex(player.coverPalette.mesh1Hex, world.auraA, worldWeight)
    : world.auraA;
  const colorB = hasCover
    ? mixHex(player.coverPalette.mesh2Hex, world.auraB, worldWeight)
    : world.auraB;

  useAudioPulse({
    sampleSpectrumBars: player.sampleSpectrumBars,
    isPlaying: player.isPlaying,
    gain: world.pulseGain,
  });

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--st-world-tint', world.tint);
    root.style.setProperty('--st-aura-a', colorA);
    root.style.setProperty('--st-aura-b', colorB);
    root.dataset.filterWorld = world.presetId;
  }, [world.tint, world.presetId, colorA, colorB]);

  return (
    <StudioAura
      colorA={colorA}
      colorB={colorB}
      intensity={player.isPlaying ? 0.6 : 0.35}
    />
  );
}
