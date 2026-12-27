import { useEffect, useRef, useState } from 'react';
import { listenToDesktop } from '../shared/desktop-client.js';
import type { DiscPlan } from '../shared/disc.js';
import type { DesktopState } from '../shared/state.js';

/** Der laufende Zustand der App; `null`, bis der Hauptprozess geantwortet hat. */
export function useDesktopState(
  onBurn: (plan: DiscPlan) => void,
): DesktopState | null {
  const [state, setState] = useState<DesktopState | null>(null);
  const burnRef = useRef(onBurn);
  burnRef.current = onBurn;
  useEffect(
    () =>
      listenToDesktop((event) => {
        if (event.type === 'state') setState(event.state);
        else if (event.type === 'burn') burnRef.current(event.plan);
      }),
    [],
  );
  return state;
}
