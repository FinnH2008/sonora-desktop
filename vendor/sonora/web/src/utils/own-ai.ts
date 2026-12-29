/**
 * Öffnet die Wahl, wo die KI läuft und mit welchem Modell. Ein Browser kennt
 * nur die KI des Servers, dort steht hier nichts. Die Desktop-App tauscht
 * dieses Modul aus und bringt eigene Modelle mit.
 */
export const chooseAi: (() => void) | null = null;
