/**
 * Holt FFmpeg für Windows nach build/ffmpeg: Klanganalyse, Radio und seltene
 * Formate brauchen es. Die Prüfsumme steht fest, damit nie etwas anderes in
 * der App landet.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const VERSION = '8.0.1';
const NAME = `ffmpeg-${VERSION}-full_build-shared`;
const URL_ = `https://github.com/GyanD/codexffmpeg/releases/download/${VERSION}/${NAME}.zip`;
const SHA256 =
  'e4a40b46e3a3f3e5f2ed28352bd1fd6c733ae3808a8743682ef7f0d4e20c7d51';
const target = path.resolve(import.meta.dirname, '../build/ffmpeg');
const stamp = path.join(target, 'VERSION');

function isThere() {
  return fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === SHA256;
}

async function download() {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(URL_);
      if (!response.ok) throw new Error(`Status ${String(response.status)}`);
      const data = Buffer.from(await response.arrayBuffer());
      const sum = createHash('sha256').update(data).digest('hex');
      if (sum !== SHA256) throw new Error(`Falsche Prüfsumme: ${sum}`);
      return data;
    } catch (error) {
      if (attempt === 3) throw error;
      console.warn(`Noch ein Versuch: ${error.message}`);
    }
  }
}

function unpack(archive, folder) {
  if (process.platform === 'win32') {
    // Das tar von Windows kann ZIP; das aus Git Bash nicht.
    const tar = path.join(process.env.SystemRoot, 'System32', 'tar.exe');
    execFileSync(tar, ['-xf', archive, '-C', folder]);
  } else {
    execFileSync('unzip', ['-q', archive, '-d', folder]);
  }
}

if (isThere()) {
  console.log(`FFmpeg ${VERSION} liegt schon da.`);
} else {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sonora-ffmpeg-'));
  try {
    const archive = path.join(work, 'ffmpeg.zip');
    fs.writeFileSync(
      archive,
      process.argv[2] ? fs.readFileSync(process.argv[2]) : await download(),
    );
    const sum = createHash('sha256')
      .update(fs.readFileSync(archive))
      .digest('hex');
    if (sum !== SHA256) throw new Error(`Falsche Prüfsumme: ${sum}`);
    unpack(archive, work);
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(target, { recursive: true });
    const bin = path.join(work, NAME, 'bin');
    for (const file of fs.readdirSync(bin)) {
      if (file === 'ffplay.exe') continue;
      fs.copyFileSync(path.join(bin, file), path.join(target, file));
    }
    fs.copyFileSync(
      path.join(work, NAME, 'LICENSE'),
      path.join(target, 'LICENSE.txt'),
    );
    fs.writeFileSync(stamp, SHA256);
    console.log(`FFmpeg ${VERSION} geholt.`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
