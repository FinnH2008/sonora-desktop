/**
 * Gibt die Änderungen einer Version aus CHANGELOG.md aus.
 *
 *   node scripts/release-notes.mjs 1.7.1
 */
import fs from 'node:fs';

const version = process.argv[2] ?? '';
const file = new URL('../CHANGELOG.md', import.meta.url);
const section = fs
  .readFileSync(file, 'utf8')
  .split(/^## /m)
  .find((part) => part.split('\n', 1)[0].trim() === version);
if (!section) {
  console.error(`Keine Änderungen zu ${version} in CHANGELOG.md`);
  process.exit(1);
}
console.log(section.slice(section.indexOf('\n')).trim());
