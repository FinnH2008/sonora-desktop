import { listenToDesktop } from './desktop-client.js';

/** So oft rechnet ein verstecktes Fenster noch, etwa für Überblendungen. */
const QUIET_FRAME_MS = 50;

const nextFrame = window.requestAnimationFrame.bind(window);
const cancelFrame = window.cancelAnimationFrame.bind(window);
let isQuiet = false;
let paused: Animation[] = [];

// Die Musik darf im Hintergrund nicht stocken, deshalb drosselt Chromium hier
// nichts. Sieht niemand hin, muss aber auch niemand 60 Bilder je Sekunde malen.
window.requestAnimationFrame = (callback) =>
  isQuiet
    ? -window.setTimeout(() => {
        callback(performance.now());
      }, QUIET_FRAME_MS)
    : nextFrame(callback);
window.cancelAnimationFrame = (id) => {
  if (id < 0) window.clearTimeout(-id);
  else cancelFrame(id);
};

function setQuiet(next: boolean): void {
  if (next === isQuiet) return;
  isQuiet = next;
  document.documentElement.toggleAttribute('data-quiet', next);
  if (!next) {
    for (const animation of paused) animation.play();
    paused = [];
    return;
  }
  // Was über CSS läuft, hält die Regel zu `data-quiet` an.
  paused = document
    .getAnimations()
    .filter(
      (animation) =>
        !(animation instanceof CSSAnimation) &&
        animation.playState === 'running' &&
        animation.effect?.getTiming().iterations === Infinity,
    );
  for (const animation of paused) animation.pause();
}

/** Beruhigt alle Bewegung, solange das große Fenster nicht zu sehen ist. */
export function restWhileHidden(onChange?: (isHidden: boolean) => void): void {
  listenToDesktop((event) => {
    if (event.type !== 'state') return;
    setQuiet(!event.state.visible);
    onChange?.(!event.state.visible);
  });
}
