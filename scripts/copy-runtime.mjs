/**
 * Legt die C++-Laufzeit von Microsoft nach build/vcruntime. Die KI-Engine ist
 * damit gebaut, und auf vielen Rechnern fehlt sie oder ist zu alt.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const FILES = ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'];
const target = path.resolve(import.meta.dirname, '../build/vcruntime');

/** Der neueste Ordner mit Dateien, die Microsoft zum Weitergeben vorsieht. */
function findRuntime() {
  const vswhere = path.join(
    process.env['ProgramFiles(x86)'],
    'Microsoft Visual Studio/Installer/vswhere.exe',
  );
  const studio = execFileSync(
    vswhere,
    ['-latest', '-products', '*', '-property', 'installationPath'],
    { encoding: 'utf8' },
  ).trim();
  const redist = path.join(studio, 'VC/Redist/MSVC');
  const versions = fs
    .readdirSync(redist)
    .filter((name) => /^\d+\.\d+\.\d+$/.test(name))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  for (const version of versions) {
    const x64 = path.join(redist, version, 'x64');
    const folder = fs.existsSync(x64)
      ? fs.readdirSync(x64).find((name) => /^Microsoft\.VC\d+\.CRT$/.test(name))
      : undefined;
    if (folder) return { version, folder: path.join(x64, folder) };
  }
  throw new Error(`Keine Laufzeit unter ${redist}`);
}

fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(target, { recursive: true });
if (process.platform === 'win32') {
  const { version, folder } = findRuntime();
  for (const file of FILES) {
    fs.copyFileSync(path.join(folder, file), path.join(target, file));
  }
  console.log(`C++-Laufzeit ${version} liegt bereit.`);
} else {
  console.warn('Die C++-Laufzeit gibt es nur unter Windows.');
}
