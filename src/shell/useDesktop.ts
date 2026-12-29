import { useEffect, useRef, useState } from 'react';
import { listenToDesktop } from '../shared/desktop-client.js';
import type { DiscPlan } from '../shared/disc.js';
import type { DesktopState } from '../shared/state.js';

/** Wünsche der Oberfläche, die der Rahmen erfüllt. */
export interface ShellRequests {
  onBurn?: (plan: DiscPlan) => void;
  onAi?: () => void;
}

/** Der laufende Zustand der App; `null`, bis der Hauptprozess geantwortet hat. */
export function useDesktopState(
  requests: ShellRequests = {},
): DesktopState | null {
  const [state, setState] = useState<DesktopState | null>(null);
  const requestsRef = useRef(requests);
  requestsRef.current = requests;
  useEffect(
    () =>
      listenToDesktop((event) => {
        if (event.type === 'state') setState(event.state);
        else if (event.type === 'burn')
          requestsRef.current.onBurn?.(event.plan);
        else if (event.type === 'ai') requestsRef.current.onAi?.();
      }),
    [],
  );
  return state;
}
