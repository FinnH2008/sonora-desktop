/** So weit darf die Uhr zwischen zwei Meldungen vorrücken, mehr war ein Sprung. */
const MAX_STEP_SEC = 5;
const HEARD_SEC = 30;

/**
 * Zählt, wie lange ein Titel wirklich lief. Die Stelle im Titel sagt das nicht:
 * Beim Öffnen der App steht der Player schon dort, wo zuletzt Schluss war, und
 * wer vorspult, hat das Übersprungene nicht gehört.
 */
export class ListenMeter {
  private itemId: string | null = null;
  private lastSec = 0;
  private listenedSec = 0;

  /** Nur aufrufen, solange der Titel läuft. */
  isHeard(itemId: string, positionSec: number, durationSec: number): boolean {
    if (itemId !== this.itemId) {
      this.itemId = itemId;
      this.listenedSec = 0;
      this.lastSec = positionSec;
    }
    const step = positionSec - this.lastSec;
    this.lastSec = positionSec;
    if (step > 0 && step <= MAX_STEP_SEC) this.listenedSec += step;
    return (
      durationSec > 0 &&
      this.listenedSec >= Math.min(HEARD_SEC, durationSec * 0.5)
    );
  }
}
