/**
 * Öffnet die Ordnerauswahl des Betriebssystems und gibt den Pfad zurück, oder
 * `null` beim Abbrechen. Ein Browser kann das nicht, dort steht hier nichts
 * und die Oberfläche zeigt eine eigene Auswahl. Die Desktop-App tauscht dieses
 * Modul aus.
 */
export const pickFolder: (() => Promise<string | null>) | null = null;
