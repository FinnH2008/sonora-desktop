import { useEffect, useState } from 'react';
import { listenToDesktop } from '../shared/desktop-client.js';
import type { DesktopState } from '../shared/state.js';

/** Der laufende Zustand der App; `null`, bis der Hauptprozess geantwortet hat. */
export function useDesktopState(): DesktopState | null {
  const [state, setState] = useState<DesktopState | null>(null);
  useEffect(
    () =>
      listenToDesktop((event) => {
        if (event.type === 'state') setState(event.state);
      }),
    [],
  );
  return state;
}
