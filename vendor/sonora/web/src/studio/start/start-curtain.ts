import { DEFAULT_APP_NAME } from '@sonora/core';
import type { QueryClient } from '@tanstack/react-query';
import { SESSION_BOOTSTRAP_QUERY_KEY } from '../../session-cache.js';
import { FULL_TIMING, type IntroTiming, QUICK_TIMING } from './start-model.js';
import { createIntro } from './start-reveal.js';
import './start.css';

const CHECK_MS = 50;
/** So lange steht der Vorhang mindestens, gerechnet ab dem Öffnen der Seite. */
const MIN_SHOWN_MS = 1000;
/** Danach geht er auf, auch wenn noch etwas fehlt. */
const MAX_WAIT_MS = 4000;
/** Antwortet der Server gar nicht, gäbe es dahinter nichts zu sehen. */
const MAX_SESSION_WAIT_MS = 12_000;
/** Cover im Blick dürfen noch kurz nachkommen. */
const MAX_COVER_WAIT_MS = 500;
const FADE_MS = 260;
/** Ruckelt es kurz, dauert die Bewegung länger, statt zu springen. */
const MAX_FRAME_MS = 34;
/** Die Schrift darf den Auftakt nicht aufhalten. */
const MAX_FONT_WAIT_MS = 400;

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

/** Bewegt etwas ohne Spuren: Danach gelten wieder die eigenen Stile. */
function enter(
  element: Element | null | undefined,
  from: Keyframe,
  to: Keyframe,
  timing: KeyframeAnimationOptions,
): void {
  element?.animate([from, to], { fill: 'backwards', ...timing });
}

/** Die App kommt durch das Loch näher, Kopfleiste und Dock schieben sich dazu. */
function enterApp(durationMs: number): void {
  const page = document.querySelector<HTMLElement>('#root main');
  if (!page) return;
  const box = page.getBoundingClientRect();
  const origin = `${String(window.innerWidth / 2 - box.left)}px ${String(window.innerHeight / 2 - box.top)}px`;
  enter(
    page,
    { scale: '0.82', transformOrigin: origin },
    { scale: '1', transformOrigin: origin },
    {
      duration: durationMs * 1.15,
      easing: 'cubic-bezier(0.16, 0.8, 0.24, 1)',
    },
  );
  if (!page.classList.contains('st-shell-main')) return;
  enter(
    page.previousElementSibling,
    { translate: '0 -40px', opacity: 0 },
    { translate: '0 0', opacity: 1 },
    {
      duration: 520,
      delay: durationMs * 0.5,
      easing: 'cubic-bezier(0.2, 0.9, 0.25, 1)',
    },
  );
  enter(
    document.querySelector('[data-studio-dock]'),
    { translate: '0 170px' },
    { translate: '0 0' },
    {
      duration: 680,
      delay: durationMs * 0.5,
      easing: 'cubic-bezier(0.2, 1.25, 0.35, 1)',
    },
  );
}

async function coversInView(): Promise<void> {
  const pending = Array.from(document.images).filter((image) => {
    if (image.complete) return false;
    const { top, bottom } = image.getBoundingClientRect();
    return bottom > 0 && top < window.innerHeight;
  });
  await Promise.race([
    Promise.allSettled(pending.map((image) => image.decode())),
    wait(MAX_COVER_WAIT_MS),
  ]);
}

/** Wartet auf Sitzung, Ansicht und Mediathek. */
async function loadApp(
  queryClient: QueryClient,
  isQuick: boolean,
): Promise<void> {
  const root = document.getElementById('root');
  const startedAt = performance.now();
  let calmChecks = 0;
  for (;;) {
    const queries = queryClient.getQueryCache().getAll();
    const isSessionKnown =
      queryClient.getQueryState(SESSION_BOOTSTRAP_QUERY_KEY)?.status !==
      'pending';
    const isViewReady =
      (root?.childElementCount ?? 0) > 0 &&
      !root?.querySelector('[aria-busy="true"]');
    const isSettled = queries.every(
      ({ state }) => state.status !== 'pending' || state.fetchStatus === 'idle',
    );
    // Oft löst eine Antwort gleich die nächste Frage aus.
    calmChecks =
      isSessionKnown && isViewReady && isSettled ? calmChecks + 1 : 0;
    const now = performance.now();
    if (calmChecks >= 3 && (isQuick || now >= MIN_SHOWN_MS)) return;
    const maxWait = isSessionKnown ? MAX_WAIT_MS : MAX_SESSION_WAIT_MS;
    if (now - startedAt > maxWait) return;
    await wait(CHECK_MS);
  }
}

/**
 * Spielt den Auftakt auf einer Leinwand: Lichtspuren kreisen, bis `ready`
 * erfüllt ist, werden zum Namen und fliegen in die App. Ein Tipp überspringt.
 */
async function play(
  curtain: HTMLElement,
  timing: IntroTiming,
  ready: Promise<void>,
  onOpening?: () => void,
): Promise<void> {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    await ready;
    curtain.style.pointerEvents = 'none';
    await curtain.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: FADE_MS,
      fill: 'forwards',
    }).finished;
    return;
  }
  await Promise.race([
    document.fonts.load("900 100px 'Inter Tight Variable'").catch(() => []),
    wait(MAX_FONT_WAIT_MS),
  ]);
  const canvas = document.createElement('canvas');
  canvas.className = 'start__canvas';
  const style = getComputedStyle(curtain);
  const intro = createIntro(canvas, {
    word: DEFAULT_APP_NAME.toUpperCase(),
    background: style.backgroundColor,
    accent: style.color,
    timing,
  });
  if (!intro) {
    await ready;
    return;
  }

  let isReady = false;
  let isSkipped = false;
  void ready.then(() => {
    isReady = true;
  });
  curtain.addEventListener('pointerdown', () => {
    isSkipped = true;
  });

  try {
    intro.draw(0, null);
  } catch {
    // Kann der Browser das nicht zeichnen, geht der Vorhang einfach auf.
    await ready;
    return;
  }
  curtain.prepend(canvas);
  // Ab jetzt zeichnet die Leinwand auch den Grund.
  curtain.dataset.playing = 'true';

  await new Promise<void>((resolve) => {
    let time = 0;
    let last: number | null = null;
    let formAt: number | null = null;
    let isOpening = false;
    const tick = (stamp: number) => {
      time += last === null ? 0 : Math.min(MAX_FRAME_MS, stamp - last) / 1000;
      last = stamp;
      if (formAt === null && isReady && (isSkipped || time >= timing.gather)) {
        formAt = time;
        curtain.dataset.forming = 'true';
      }
      if (formAt !== null) {
        const leave = formAt + timing.form + timing.hold;
        // Wer tippt, muss nicht auf den Namen warten.
        if (isSkipped && time < leave) formAt -= leave - time;
        const start = formAt + timing.form + timing.hold;
        if (!isOpening && time >= start) {
          isOpening = true;
          curtain.style.pointerEvents = 'none';
          onOpening?.();
        }
        if (time >= start + timing.burst) {
          resolve();
          return;
        }
      }
      try {
        intro.draw(time, formAt);
      } catch {
        // Lieber ohne Auftakt weiter als vor einem stehenden Bild.
        resolve();
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/** Unbenutzter Vorhang, um den Auftakt noch einmal zu zeigen. */
let spare: HTMLElement | null = null;
let markOver = (): void => undefined;
const over = new Promise<void>((resolve) => {
  markOver = resolve;
});

/** Wartet, bis der Auftakt vorbei ist. */
export function whenStartIsOver(): Promise<void> {
  return over;
}

/**
 * Hebt den Vorhang aus der HTML-Datei: Lichtspuren kreisen, bis die Mediathek
 * geladen ist, werden zum Namen und fliegen am Betrachter vorbei in die App.
 * Fehlt der Vorhang, passiert nichts.
 */
export async function openStartCurtain(
  queryClient: QueryClient,
): Promise<void> {
  const curtain = document.getElementById('start');
  if (!curtain) {
    markOver();
    return;
  }
  spare = curtain.cloneNode(true) as HTMLElement;
  const isQuick = document.documentElement.dataset.start === 'quick';
  const timing = isQuick ? QUICK_TIMING : FULL_TIMING;
  try {
    const ready = loadApp(queryClient, isQuick).then(coversInView);
    await play(curtain, timing, ready, () => {
      enterApp(timing.burst * 1000);
    });
  } finally {
    curtain.remove();
    markOver();
  }
}

/** Zeigt den Auftakt noch einmal über allem, was gerade offen ist. */
export async function replayStart(): Promise<void> {
  if (!spare || document.getElementById('start')) return;
  const curtain = spare.cloneNode(true) as HTMLElement;
  document.body.append(curtain);
  try {
    await play(curtain, FULL_TIMING, Promise.resolve());
  } finally {
    curtain.remove();
  }
}
