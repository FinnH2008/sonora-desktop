import type { DesktopState } from '../shared/state.js';

type Offer = DesktopState['speakerOffer'];

let offer: Offer = null;
const listeners = new Set<() => void>();

export function setSpeakerOffer(next: Offer): void {
  // Der Zustand kommt oft, das Angebot ändert sich fast nie.
  if (offer?.id === next?.id && offer?.name === next?.name) return;
  offer = next;
  for (const listener of listeners) listener();
}

/** Ersetzt `utils/speaker-offer`: Diesen PC können andere Geräte steuern. */
export const speakerOffer = {
  read: (): Offer => offer,
  subscribe: (onChange: () => void) => {
    listeners.add(onChange);
    return () => {
      listeners.delete(onChange);
    };
  },
};
