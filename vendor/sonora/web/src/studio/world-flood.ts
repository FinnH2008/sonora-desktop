/**
 * Farbflut beim Filterwechsel: Vom angetippten Filter breitet sich seine
 * Farbe als Welle über den Bildschirm aus, während sich Cover und
 * Hintergrund verwandeln. Entfällt bei „Bewegung reduzieren“.
 */
export function launchWorldFlood(source: Element, tint: string): void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (typeof document.body.animate !== 'function') return;
  const rect = source.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const reach = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y),
  );
  const wave = document.createElement('div');
  wave.setAttribute('aria-hidden', 'true');
  Object.assign(wave.style, {
    position: 'fixed',
    left: `${String(x - reach)}px`,
    top: `${String(y - reach)}px`,
    width: `${String(reach * 2)}px`,
    height: `${String(reach * 2)}px`,
    borderRadius: '50%',
    pointerEvents: 'none',
    zIndex: '72',
    mixBlendMode: 'screen',
    background: `radial-gradient(circle, transparent 48%, ${tint} 66%, transparent 71%)`,
  });
  document.body.append(wave);
  const flood = wave.animate(
    [
      { transform: 'scale(0.04)', opacity: 0.7 },
      { transform: 'scale(1.35)', opacity: 0 },
    ],
    { duration: 950, easing: 'cubic-bezier(.2,.7,.25,1)' },
  );
  const remove = () => {
    wave.remove();
  };
  flood.addEventListener('finish', remove);
  flood.addEventListener('cancel', remove);
}
