/* global document, localStorage, sessionStorage */

// Läuft vor dem ersten Bild, damit die Platte gleich in der richtigen
// Helligkeit daliegt. Eingebettet ginge es nicht: Sonora verbietet Skripte im
// HTML.
(function prepareStart() {
  const root = document.documentElement;
  try {
    const prefs = JSON.parse(localStorage.getItem('sonora.ui.prefs.v1'));
    if (prefs && prefs.theme === 'light') root.dataset.theme = 'light';
  } catch {
    // Ohne lesbare Einstellungen bleibt es dunkel, wie in der App.
  }
  try {
    // Beim Neuladen im selben Fenster geht es schneller auf.
    if (sessionStorage.getItem('sonora:started')) root.dataset.start = 'quick';
    sessionStorage.setItem('sonora:started', '1');
  } catch {
    // Ohne Speicher gibt es immer den ganzen Auftritt.
  }
})();
