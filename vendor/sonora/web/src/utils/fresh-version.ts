/** Öfter lohnt es nicht, nach einer neuen Fassung zu fragen. */
const LOOK_EVERY_MS = 60_000;
/** Hier entsteht etwas, das noch nicht gespeichert ist. */
const DRAFT_PAGES = /\/(neu|regeln)-/;

/** Das Programm trägt seine Fassung im Dateinamen. */
export function programOf(html: string): string | null {
  return /<script type="module"[^>]* src="([^"]+)"/.exec(html)?.[1] ?? null;
}

/** Liegt im Hintergrund, nichts spielt, und niemand steckt mitten in etwas. */
export function canReloadUnnoticed(
  page: Pick<
    Document,
    'visibilityState' | 'querySelector' | 'querySelectorAll'
  >,
  hash: string,
): boolean {
  if (page.visibilityState !== 'hidden' || DRAFT_PAGES.test(hash)) return false;
  if (page.querySelector('[aria-modal="true"], [aria-busy="true"]')) {
    return false;
  }
  const media = page.querySelectorAll<HTMLMediaElement>('audio, video');
  const fields = page.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    'textarea, input[type="text"], input[type="search"], input:not([type])',
  );
  return (
    Array.from(media).every(({ paused }) => paused) &&
    Array.from(fields).every(({ value }) => value === '')
  );
}

/**
 * Eine App auf dem Startbildschirm bleibt oft tagelang offen und bekäme nie
 * eine neue Fassung. Deshalb fragt sie beim Zurückkommen den Server und lädt
 * sich neu, sobald sie wieder im Hintergrund liegt. Ein Service Worker genügt
 * dafür nicht: Im Heimnetz ohne HTTPS gibt es keinen.
 */
export function keepFresh(isBusy: () => boolean): void {
  const running = document
    .querySelector('script[type="module"][src]')
    ?.getAttribute('src');
  if (!running) return;
  let isOutdated = false;
  let lookedAt = Date.now();

  const look = async () => {
    const response = await fetch('/', { cache: 'no-store' });
    const latest = response.ok ? programOf(await response.text()) : null;
    isOutdated = latest !== null && latest !== running;
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      if (
        isOutdated &&
        !isBusy() &&
        canReloadUnnoticed(document, window.location.hash)
      ) {
        window.location.reload();
      }
      return;
    }
    if (isOutdated || Date.now() - lookedAt < LOOK_EVERY_MS) return;
    lookedAt = Date.now();
    // Ohne Netz bleibt es bei der Fassung, die da ist.
    look().catch(() => undefined);
  });
}
