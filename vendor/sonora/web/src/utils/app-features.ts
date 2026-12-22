/**
 * Läuft die Oberfläche ganz ohne Server? Im Browser nie. Die Desktop-App
 * tauscht dieses Modul aus; spielt sie nur Musik vom eigenen Rechner, zeigt die
 * Oberfläche nichts an, was einen Server braucht.
 */
export function isStandalone(): boolean {
  return false;
}
