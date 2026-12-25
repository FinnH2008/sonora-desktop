import type { QueryClient } from '@tanstack/react-query';
import { SESSION_BOOTSTRAP_QUERY_KEY } from '../../session-cache.js';
import { litGrooves } from './start-model.js';
import { playReveal } from './start-reveal.js';
import './start.css';

const CHECK_MS = 50;
/** So lange liegt die Platte mindestens da, gerechnet ab dem Öffnen der Seite. */
const MIN_SHOWN_MS = 1000;
/** Danach geht sie auf, auch wenn noch etwas fehlt. */
const MAX_WAIT_MS = 4000;
/** Antwortet der Server gar nicht, gäbe es dahinter nichts zu sehen. */
const MAX_SESSION_WAIT_MS = 12_000;
/** Cover im Blick dürfen noch kurz nachkommen. */
const MAX_COVER_WAIT_MS = 500;
const REVEAL_MS = 1150;
const QUICK_REVEAL_MS = 720;
const FADE_MS = 260;
/** Beim Wiederholen gibt es nichts zu laden, die Rillen leuchten im Gleichschritt. */
const REPLAY_STEP_MS = 190;
/** So lange blendet die gezeichnete Platte über die aus dem HTML. */
const HANDOVER_MS = 170;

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

/** Wartet auf Sitzung, Ansicht und Mediathek; jeder Schritt lässt eine Rille leuchten. */
async function loadApp(
  queryClient: QueryClient,
  grooves: Element[],
  isQuick: boolean,
): Promise<void> {
  const root = document.getElementById('root');
  const startedAt = performance.now();
  let lit = 0;
  let calmChecks = 0;
  for (;;) {
    const queries = queryClient.getQueryCache().getAll();
    const isSessionKnown =
      queryClient.getQueryState(SESSION_BOOTSTRAP_QUERY_KEY)?.status !==
      'pending';
    const target = litGrooves({
      isSessionKnown,
      isViewReady:
        (root?.childElementCount ?? 0) > 0 &&
        !root?.querySelector('[aria-busy="true"]'),
      settled: queries.filter(
        ({ state }) =>
          state.status !== 'pending' || state.fetchStatus === 'idle',
      ).length,
      total: queries.length,
    });
    // Eine nach der anderen, sonst ist der Weg nach innen nicht zu sehen.
    lit = isQuick ? target : Math.min(target, lit + 0.5);
    grooves.forEach((groove, index) => {
      groove.toggleAttribute('data-lit', index < Math.floor(lit));
    });
    // Oft löst eine Antwort gleich die nächste Frage aus.
    calmChecks = target === grooves.length ? calmChecks + 1 : 0;
    const now = performance.now();
    const isShown =
      isQuick || (now >= MIN_SHOWN_MS && Math.floor(lit) >= grooves.length);
    if (calmChecks >= 3 && isShown) return;
    const maxWait = isSessionKnown ? MAX_WAIT_MS : MAX_SESSION_WAIT_MS;
    if (now - startedAt > maxWait) return;
    await wait(CHECK_MS);
  }
}

/** Öffnet die Platte. Danach ist der Vorhang weg. */
async function lift(
  curtain: HTMLElement,
  disc: HTMLElement,
  grooves: Element[],
  durationMs: number,
  onOpening?: () => void,
): Promise<void> {
  curtain.style.pointerEvents = 'none';
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    await curtain.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: FADE_MS,
      fill: 'forwards',
    }).finished;
    return;
  }
  const canvas = document.createElement('canvas');
  canvas.className = 'start__canvas';
  curtain.prepend(canvas);
  const reveal = playReveal(
    canvas,
    {
      background: getComputedStyle(curtain).backgroundColor,
      accent: getComputedStyle(disc).color,
      grooves: grooves.map((groove) => getComputedStyle(groove).color),
    },
    disc.offsetWidth / 2,
    durationMs,
    (elapsed) => {
      disc.style.opacity = String(Math.max(0, 1 - elapsed / HANDOVER_MS));
    },
  );
  // Ab jetzt deckt die Leinwand ab, was noch zu sein soll.
  curtain.dataset.opening = 'true';
  onOpening?.();
  await reveal;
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
 * Hebt den Vorhang aus der HTML-Datei: Eine Schallplatte liegt da, bis die
 * Mediathek geladen ist, dann öffnet sich ihr Label und man fliegt hindurch in
 * die App. Fehlt der Vorhang, passiert nichts.
 */
export async function openStartCurtain(
  queryClient: QueryClient,
): Promise<void> {
  const curtain = document.getElementById('start');
  const disc = curtain?.querySelector<HTMLElement>('.start__disc');
  if (!curtain || !disc) {
    markOver();
    return;
  }
  spare = curtain.cloneNode(true) as HTMLElement;
  const isQuick = document.documentElement.dataset.start === 'quick';
  const grooves = Array.from(curtain.querySelectorAll('.start__groove'));
  try {
    await loadApp(queryClient, grooves, isQuick);
    await coversInView();
    const duration = isQuick ? QUICK_REVEAL_MS : REVEAL_MS;
    await lift(curtain, disc, grooves, duration, () => {
      enterApp(duration);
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
  const disc = curtain.querySelector<HTMLElement>('.start__disc');
  if (!disc) return;
  const grooves = Array.from(curtain.querySelectorAll('.start__groove'));
  document.body.append(curtain);
  try {
    await wait(REPLAY_STEP_MS * 2);
    for (const groove of grooves) {
      groove.toggleAttribute('data-lit', true);
      await wait(REPLAY_STEP_MS);
    }
    await wait(REPLAY_STEP_MS);
    await lift(curtain, disc, grooves, REVEAL_MS);
  } finally {
    curtain.remove();
  }
}
