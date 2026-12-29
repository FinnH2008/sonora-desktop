/** Schreibt THIRD-PARTY.txt: die Lizenzen aller Pakete, die in der App stecken. */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const BUNDLED = [
  '@fastify/cookie',
  '@fastify/static',
  '@noble/ciphers',
  '@noble/hashes',
  '@tanstack/react-query',
  'fastify',
  'motion',
  'music-metadata',
  'react',
  'react-dom',
  'tailwindcss',
  'zod',
];

function findPackage(name, from) {
  const paths = createRequire(path.join(from, 'x.js')).resolve.paths(name);
  for (const base of paths ?? []) {
    const directory = path.join(base, name);
    if (fs.existsSync(path.join(directory, 'package.json'))) {
      return fs.realpathSync(directory);
    }
  }
  throw new Error(`Paket fehlt: ${name}`);
}

const found = new Map();
function collect(name, from) {
  if (found.has(name)) return;
  const directory = findPackage(name, from);
  const { version, license, dependencies } = JSON.parse(
    fs.readFileSync(path.join(directory, 'package.json'), 'utf8'),
  );
  const file = fs
    .readdirSync(directory)
    .find((entry) => /^licen[cs]e/i.test(entry));
  found.set(name, {
    version,
    license,
    text: file
      ? fs.readFileSync(path.join(directory, file), 'utf8').trim()
      : `Lizenz: ${license}`,
  });
  for (const child of Object.keys(dependencies ?? {})) {
    if (child !== 'tslib' && !child.startsWith('@types/')) {
      collect(child, directory);
    }
  }
}
for (const name of BUNDLED) collect(name, root);

const fonts = path.join(root, 'vendor/sonora/web/public/fonts');
const parts = [
  'Sonora für Windows steht unter der AGPL-3.0-only (siehe LICENSE).\nDarin stecken diese freien Pakete und Schriften. Die Lizenzen von Electron und\nChromium liegen neben dem Programm in LICENSE.electron.txt und\nLICENSES.chromium.html.\n\nDaneben liegt FFmpeg 8.0.1 als eigenes Programm (resources/ffmpeg) unter der\nGPL-3.0, gebaut von Gyan Doshi. Quelltext: https://github.com/FFmpeg/FFmpeg,\nStand n8.0.1; Bau: https://github.com/GyanD/codexffmpeg/releases/tag/8.0.1\n\nDie C++-Laufzeit von Microsoft (resources/vcruntime) ist unverändert und wird so\nweitergegeben, wie es die Lizenz von Visual Studio für diese Dateien vorsieht.\n\nWer die KI auf diesem Rechner einschaltet, lädt dazu:\nllama.cpp (MIT), https://github.com/ggml-org/llama.cpp, samt libomp\n(Apache-2.0 mit LLVM-Ausnahme); Gemma 4 von Google (Apache-2.0),\nhttps://huggingface.co/ggml-org; Qwen3 von Alibaba Cloud (Apache-2.0),\nhttps://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF.',
  ...[...found]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(
      ([name, { version, license, text }]) =>
        `${name} ${version} (${license})\n\n${text}`,
    ),
  ...['Inter', 'InterTight'].map(
    (name) =>
      `Schrift ${name} (OFL-1.1)\n\n${fs.readFileSync(path.join(fonts, `OFL-${name}.txt`), 'utf8').trim()}`,
  ),
];
fs.writeFileSync(
  path.join(root, 'THIRD-PARTY.txt'),
  `${parts.join(`\n\n${'-'.repeat(78)}\n\n`)}\n`,
);
console.log([...found].map(([n, p]) => `${n} ${p.license}`).join('\n'));
