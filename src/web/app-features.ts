/** Der Rahmen lädt die Oberfläche ohne Server als `ui.html?lokal`. */
const standalone = new URLSearchParams(window.location.search).has('lokal');

export function isStandalone(): boolean {
  return standalone;
}

export function isDesktopApp(): boolean {
  return true;
}
