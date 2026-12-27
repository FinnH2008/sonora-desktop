/**
 * Übersetzt den Helfer zum Brennen nach build/burner. Der Übersetzer gehört
 * zu Windows; unter Linux tut es der von Mono, um Fehler früh zu sehen.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const target = path.join(root, 'build/burner');
const sources = fs
  .readdirSync(path.join(root, 'burner'))
  .filter((name) => name.endsWith('.cs'))
  .map((name) => path.join(root, 'burner', name));
const compiler =
  process.platform === 'win32'
    ? path.join(
        process.env.SystemRoot,
        'Microsoft.NET/Framework64/v4.0.30319/csc.exe',
      )
    : 'mcs';
fs.mkdirSync(target, { recursive: true });
execFileSync(
  compiler,
  [
    '-nologo',
    '-optimize+',
    '-langversion:5',
    '-target:exe',
    '-platform:x64',
    `-out:${path.join(target, 'sonora-brenner.exe')}`,
    '-r:System.Web.Extensions.dll',
    '-r:Microsoft.CSharp.dll',
    '-r:System.Core.dll',
    ...sources,
  ],
  { stdio: 'inherit' },
);
console.log(`Fertig: ${path.join(target, 'sonora-brenner.exe')}`);
