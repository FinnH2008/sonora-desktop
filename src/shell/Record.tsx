import { useReducedMotion } from 'motion/react';
import { useEffect, useRef } from 'react';

const TURN_MS = 1800;
/** So lange braucht der Teller, bis er läuft oder steht. */
const RAMP_MS = 1100;

/** Eine Schallplatte mit dem Cover als Etikett, die an- und ausläuft. */
export function Record({
  cover,
  playing,
  className = '',
}: {
  cover: string | null;
  playing: boolean;
  className?: string;
}) {
  const discRef = useRef<HTMLSpanElement>(null);
  const turn = useRef<Animation | null>(null);
  const isStill = useReducedMotion() ?? false;

  useEffect(() => {
    const disc = discRef.current;
    if (!disc || isStill) return;
    const animation = disc.animate(
      [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }],
      { duration: TURN_MS, iterations: Infinity },
    );
    animation.playbackRate = 0;
    turn.current = animation;
    return () => {
      animation.cancel();
      turn.current = null;
    };
  }, [isStill]);

  useEffect(() => {
    const animation = turn.current;
    if (!animation) return;
    const from = animation.playbackRate;
    const to = playing ? 1 : 0;
    if (from === to) return;
    if (to === 1) animation.play();
    const start = performance.now();
    let frame = requestAnimationFrame(function ramp(now) {
      const t = Math.min(1, (now - start) / RAMP_MS);
      animation.playbackRate = from + (to - from) * (1 - (1 - t) ** 2);
      if (t < 1) frame = requestAnimationFrame(ramp);
      // Eine stehende Platte soll auch den Rechner nicht beschäftigen.
      else if (to === 0) animation.pause();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [playing, isStill]);

  return (
    <span className={`rc ${className}`} aria-hidden="true">
      <span ref={discRef} className="rc-disc">
        {cover ? (
          <img key={cover} src={cover} alt="" draggable={false} />
        ) : (
          <span className="rc-label" />
        )}
        <span className="rc-hole" />
      </span>
      <span className="rc-shine" />
    </span>
  );
}
