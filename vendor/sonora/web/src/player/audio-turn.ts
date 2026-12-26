/**
 * Musik und Gesprochenes teilen sich die Ohren: Wer loslegt, ist dran, der
 * andere hält an. Danach gehören ihm auch Sperrbildschirm und Medientasten.
 */
export type AudioTurn = 'music' | 'spoken';

let turn: AudioTurn = 'music';
const listeners = new Set<() => void>();

export const currentTurn = (): AudioTurn => turn;

export function takeTurn(next: AudioTurn): void {
  if (turn === next) return;
  turn = next;
  for (const listener of [...listeners]) listener();
}

export function onTurnChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
