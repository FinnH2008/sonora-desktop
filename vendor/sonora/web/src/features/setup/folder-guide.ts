const EXAMPLE_PATH = '/pfad/zu/deiner/musik';

/**
 * Zeile für die Datei .env. In einfachen Anführungszeichen nimmt Docker
 * Compose Leerzeichen, Dollarzeichen und Backslashes wörtlich.
 */
export function musicPathLine(input: string): string {
  const path =
    input
      .trim()
      .replace(/^(["'])(.*)\1$/, '$2')
      .replace(/[\r\n]+/g, '') || EXAMPLE_PATH;
  return `MUSIC_HOST_PATH='${path.replaceAll("'", "\\'")}'`;
}
