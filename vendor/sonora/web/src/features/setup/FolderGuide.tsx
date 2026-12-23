import { useState } from 'react';
import { Input } from '../../design-system/components.js';
import { CopyButton } from '../account/SecretParts.js';
import { musicPathLine } from './folder-guide.js';

const RESTART_COMMAND = 'docker compose up -d';

function Step({ number, children }: { number: number; children: string }) {
  return (
    <p className="flex gap-3 text-[15px] leading-relaxed">
      <span
        aria-hidden="true"
        className="st-display w-4 shrink-0 text-[20px] font-bold leading-tight text-[var(--st-accent)]"
      >
        {number}
      </span>
      {children}
    </p>
  );
}

function Line({ text, ariaLabel }: { text: string; ariaLabel: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-[var(--st-bg)] py-2 pl-4 pr-2">
      <code className="min-w-0 flex-1 select-all text-[14px] [overflow-wrap:anywhere]">
        {text}
      </code>
      <CopyButton text={text} ariaLabel={ariaLabel} />
    </div>
  );
}

/** Schreibt die Zeile, mit der Docker den Musikordner findet. */
export function FolderGuide() {
  const [path, setPath] = useState('');
  return (
    <div className="space-y-4">
      <Input
        label="Ordner auf dem Server"
        placeholder="/mnt/media/Musik"
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        value={path}
        onChange={(event) => {
          setPath(event.target.value);
        }}
      />
      <Step number={1}>
        Schreib diese Zeile in die Datei „.env“ neben deiner docker-compose.yml.
      </Step>
      <Line text={musicPathLine(path)} ariaLabel="Zeile für .env kopieren" />
      <Step number={2}>
        Starte Sonora neu und lade diese Seite noch einmal.
      </Step>
      <Line text={RESTART_COMMAND} ariaLabel="Befehl kopieren" />
      <p className="text-[14px] text-[var(--st-text-2)]">
        Bei Portainer oder CasaOS trägst du MUSIC_HOST_PATH als
        Umgebungsvariable ein. Dein Konto bleibt beim Neustart erhalten.
      </p>
    </div>
  );
}
