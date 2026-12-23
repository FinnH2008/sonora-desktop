import {
  animate,
  motion,
  useMotionTemplate,
  useMotionValue,
} from 'motion/react';
import { useEffect, useState } from 'react';
import {
  type LogoVariantOption,
  logoDataUrl,
} from '../../vendor/sonora/web/src/components/BrandLogo.js';
import { SPRING } from '../../vendor/sonora/web/src/studio/motion.js';

const GROOVES = [74, 104, 136, 170, 206];
/** Lädt die Oberfläche gar nicht, soll wenigstens der Vorhang nicht stören. */
const LONGEST_MS = 6000;

/**
 * Der Auftakt: Rillen ziehen sich um das Logo, und sobald die Oberfläche
 * steht, öffnet sich die Platte wie eine Blende.
 */
export function Curtain({
  isReady,
  logo,
}: {
  isReady: boolean;
  logo: LogoVariantOption['id'];
}) {
  const [isGone, setGone] = useState(false);
  const [isLate, setLate] = useState(false);
  const radius = useMotionValue(0);
  const mask = useMotionTemplate`radial-gradient(circle at 50% 50%, transparent ${radius}px, #000 calc(${radius}px + 2px))`;
  const isOpen = isReady || isLate;

  useEffect(() => {
    const timer = setTimeout(() => {
      setLate(true);
    }, LONGEST_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const edge = Math.hypot(window.innerWidth, window.innerHeight) / 2 + 40;
    const opening = animate(radius, edge, {
      duration: 0.95,
      delay: 0.5,
      ease: [0.7, 0, 0.2, 1],
      onComplete: () => {
        setGone(true);
      },
    });
    return () => {
      opening.stop();
    };
  }, [isOpen, radius]);

  if (isGone) return null;
  return (
    <motion.div
      aria-hidden="true"
      className="ct"
      style={{ maskImage: mask, WebkitMaskImage: mask }}
      exit={{ opacity: 0 }}
    >
      <svg viewBox="-220 -220 440 440">
        {GROOVES.map((r, index) => (
          <motion.circle
            key={r}
            r={r}
            fill="none"
            stroke="var(--st-accent)"
            strokeWidth="1.5"
            strokeLinecap="round"
            initial={{ pathLength: 0, opacity: 0, rotate: index * 70 }}
            animate={{
              pathLength: 1,
              opacity: 0.75 - index * 0.13,
              rotate: index * 70 + 200,
              scale: isOpen ? 3.4 : 1,
            }}
            transition={{
              pathLength: {
                duration: 0.9,
                delay: index * 0.07,
                ease: [0.3, 0, 0.2, 1],
              },
              rotate: { duration: 2.4, ease: 'easeOut' },
              opacity: { duration: 0.3, delay: index * 0.07 },
              scale: { duration: 1, delay: 0.5, ease: [0.7, 0, 0.2, 1] },
            }}
          />
        ))}
      </svg>
      <motion.img
        src={logoDataUrl(logo)}
        alt=""
        initial={{ scale: 0, rotate: -120 }}
        animate={
          isOpen ? { scale: [1, 1.12, 0], rotate: 0 } : { scale: 1, rotate: 0 }
        }
        transition={isOpen ? { duration: 0.7, delay: 0.1 } : SPRING.bouncy}
      />
    </motion.div>
  );
}
