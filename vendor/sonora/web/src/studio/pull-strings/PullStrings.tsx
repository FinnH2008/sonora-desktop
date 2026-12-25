import { useQueryClient } from '@tanstack/react-query';
import { useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { useUiPrefs } from '../ui-prefs.js';
import { StringField } from './string-field.js';
import { pullDistance } from './string-model.js';
import './pull-strings.css';

/** Bereiche mit eigener Wischgeste. */
const OWN_GESTURE =
  '[data-no-sheet-swipe], [role="slider"], .touch-none, canvas, input, textarea';
/** Kürzer wirkt das Laden wie ein Zucken. */
const MIN_LOADING_MS = 850;
/** Ohne Netz warten Anfragen endlos; dann gibt die Seite trotzdem wieder auf. */
const MAX_LOADING_MS = 8000;

/** Seite nach unten ziehen, Saiten spannen, loslassen: alles lädt neu. */
export function PullStrings({ isDisabled }: { isDisabled: boolean }) {
  return useUiPrefs().pullToRefresh && !isDisabled ? <Strings /> : null;
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

/** Steckt der Finger in einer Liste, die selbst noch nach oben scrollen kann? */
function isInsideScrolledList(target: Element, page: Element): boolean {
  let element: Element | null = target;
  while (element && element !== page) {
    if (element.scrollTop > 0) return true;
    element = element.parentElement;
  }
  return false;
}

function Strings() {
  const queryClient = useQueryClient();
  const isCalm = useReducedMotion() ?? false;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const waveRef = useRef<HTMLDivElement | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    const page = document.querySelector<HTMLElement>('.st-shell-main');
    if (!canvas || !page) return undefined;
    const field = new StringField(canvas, page, isCalm);
    const root = document.documentElement;
    const previous = root.style.overscrollBehaviorY;
    // Sonst lädt der Browser mit seiner eigenen Anzeige gleich mit neu.
    root.style.overscrollBehaviorY = 'contain';
    let start: { x: number; y: number } | null = null;
    let isPulling = false;
    let isAlive = true;

    const reload = async () => {
      setIsLoading(true);
      await Promise.race([
        Promise.allSettled([
          queryClient.invalidateQueries(),
          wait(MIN_LOADING_MS),
        ]),
        wait(MAX_LOADING_MS),
      ]);
      if (!isAlive) return;
      setIsLoading(false);
      field.finish();
      if (isCalm) return;
      waveRef.current?.animate(
        [
          { transform: 'translateY(-100%)', opacity: 0 },
          { opacity: 1, offset: 0.25 },
          { transform: 'translateY(100vh)', opacity: 0 },
        ],
        { duration: 760, easing: 'cubic-bezier(0.3, 0.1, 0.5, 1)' },
      );
    };

    const onStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      const { target } = event;
      start =
        touch &&
        event.touches.length === 1 &&
        window.scrollY <= 0 &&
        !field.isBusy &&
        target instanceof Element &&
        page.contains(target) &&
        !target.closest(OWN_GESTURE) &&
        !isInsideScrolledList(target, page)
          ? { x: touch.clientX, y: touch.clientY }
          : null;
    };
    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!start || !touch) return;
      const down = touch.clientY - start.y;
      if (!isPulling) {
        if (down <= 0 || Math.abs(touch.clientX - start.x) > down) {
          // Die erste Richtung entscheidet: Blättern und Wischen gehen vor.
          if (Math.hypot(touch.clientX - start.x, down) > 6) start = null;
          return;
        }
        isPulling = true;
        const header = page.previousElementSibling?.getBoundingClientRect();
        field.grab(Math.max(0, header?.bottom ?? 0));
      }
      // Die Seite bewegen wir selbst; das Gummiband des Browsers stört dabei.
      if (event.cancelable) event.preventDefault();
      if (field.pull(pullDistance(down), touch.clientX)) {
        triggerHapticFeedback(12);
      }
    };
    const onEnd = () => {
      start = null;
      if (!isPulling) return;
      isPulling = false;
      if (field.release()) void reload();
    };

    // Wer mitscrollt, darf den Finger bremsen. Deshalb hört die Geste nur zu,
    // solange die Seite ganz oben steht.
    let isListening = false;
    const listen = () => {
      const isTop = window.scrollY <= 0;
      if (isTop === isListening) return;
      isListening = isTop;
      if (isTop) {
        window.addEventListener('touchmove', onMove, { passive: false });
      } else {
        window.removeEventListener('touchmove', onMove);
      }
    };
    listen();
    window.addEventListener('scroll', listen, { passive: true });
    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchend', onEnd, { passive: true });
    window.addEventListener('touchcancel', onEnd, { passive: true });
    return () => {
      isAlive = false;
      root.style.overscrollBehaviorY = previous;
      window.removeEventListener('scroll', listen);
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
      field.destroy();
    };
  }, [queryClient, isCalm]);

  return (
    <>
      <span role="status" className="sr-only">
        {isLoading ? 'Wird neu geladen' : ''}
      </span>
      <canvas ref={canvasRef} className="pull-strings" aria-hidden="true" />
      <div ref={waveRef} className="pull-wave" aria-hidden="true" />
    </>
  );
}
