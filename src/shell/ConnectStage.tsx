import { AnimatePresence, motion } from 'motion/react';
import { type FormEvent, useRef, useState } from 'react';
import {
  LOGO_VARIANTS,
  logoDataUrl,
} from '../../vendor/sonora/web/src/components/BrandLogo.js';
import { loadUiPrefs } from '../../vendor/sonora/web/src/prefs.js';
import { ConfirmDialog } from '../../vendor/sonora/web/src/design-system/components.js';
import { SPRING } from '../../vendor/sonora/web/src/studio/motion.js';
import { callDesktop } from '../shared/desktop-client.js';
import type {
  DesktopState,
  FoundServer,
  KnownServer,
} from '../shared/state.js';
import { Sonar, type SonarMood, sonarSpot } from './Sonar.js';

const rise = (delay: number) => ({
  initial: { opacity: 0, y: 22, filter: 'blur(8px)' },
  animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
  transition: { ...SPRING.glide, delay },
});

/** Erster Start: Wo steht der Server? */
export function ConnectStage({ state }: { state: DesktopState }) {
  const { knownServers, hasLocalMusic } = state;
  const [address, setAddress] = useState('');
  const [pulse, setPulse] = useState(0);
  const [busy, setBusy] = useState<'connect' | 'search' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [found, setFound] = useState<FoundServer[] | null>(null);
  const [leaving, setLeaving] = useState<KnownServer | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const logo = loadUiPrefs().logoVariant ?? LOGO_VARIANTS[0]?.id ?? 'rille';

  const mood: SonarMood =
    busy !== null
      ? 'searching'
      : problem
        ? 'error'
        : found?.length
          ? 'found'
          : 'idle';

  async function connect(target: string) {
    setBusy('connect');
    setProblem(null);
    try {
      // Klappt es, wechselt der Rahmen von selbst zur Oberfläche.
      await callDesktop('connect', { address: target });
    } catch (error) {
      setProblem(
        error instanceof Error ? error.message : 'Das hat nicht geklappt.',
      );
      inputRef.current?.focus();
    } finally {
      setBusy(null);
    }
  }

  /** Ohne Server: Der gewählte Musikordner genügt. */
  async function useThisPc() {
    setPulse((value) => value + 1);
    setProblem(null);
    try {
      await callDesktop(hasLocalMusic ? 'local/open' : 'folders/add');
    } catch {
      setProblem('Dieser Ordner lässt sich nicht öffnen.');
    }
  }

  async function search() {
    setBusy('search');
    setProblem(null);
    setFound(null);
    try {
      const { servers } = await callDesktop<{ servers: FoundServer[] }>(
        'discover',
      );
      setFound(servers);
    } catch {
      setFound([]);
    } finally {
      setBusy(null);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (address.trim() && busy === null) void connect(address);
  }

  return (
    <motion.section
      aria-label="Mit dem Server verbinden"
      className="sh-stage grid items-center overflow-y-auto bg-[var(--st-bg)] lg:grid-cols-[minmax(400px,5fr)_6fr]"
      exit={{
        opacity: 0,
        scale: 1.12,
        filter: 'blur(14px)',
        transition: { duration: 0.35 },
      }}
    >
      <div className="relative order-2 mx-auto w-full max-w-[460px] px-8 pb-12 lg:order-1 lg:mr-0 lg:pb-0">
        <motion.h1
          {...rise(0.1)}
          className="st-display text-[clamp(38px,4.6vw,62px)] font-semibold leading-[0.98]"
        >
          Wo steht deine Musik?
        </motion.h1>
        <motion.p
          {...rise(0.2)}
          className="mt-5 text-[16px] leading-relaxed text-[var(--st-text-2)]"
        >
          Auf deinem Sonora-Server oder gleich hier auf diesem Rechner. Du
          kannst später jederzeit wechseln.
        </motion.p>

        {knownServers.length > 0 ? (
          <motion.ul
            {...rise(0.25)}
            aria-label="Deine Server"
            className="mt-7 border-y border-[var(--st-hairline)]"
          >
            <AnimatePresence initial={false}>
              {knownServers.map((known) => (
                <motion.li
                  key={known.origin}
                  layout
                  exit={{ opacity: 0, x: 60, height: 0 }}
                  transition={SPRING.soft}
                  className="flex items-center border-b border-[var(--st-hairline)] last:border-0"
                >
                  <motion.button
                    type="button"
                    disabled={busy !== null}
                    whileHover="over"
                    whileTap={{ scale: 0.98 }}
                    className="flex min-w-0 flex-1 items-center gap-4 py-3 text-left disabled:opacity-50"
                    onClick={() => {
                      setPulse((value) => value + 1);
                      void connect(known.origin);
                    }}
                  >
                    <motion.span
                      aria-hidden="true"
                      className="relative h-11 w-11 shrink-0"
                      variants={{ over: { rotate: 140, scale: 1.08 } }}
                      transition={SPRING.glide}
                    >
                      <span className="kf-disc" />
                    </motion.span>
                    <span className="min-w-0">
                      <span className="block truncate text-[16px] font-semibold">
                        {known.name}
                      </span>
                      <span className="block truncate text-[14px] text-[var(--st-text-2)]">
                        {new URL(known.origin).host}
                        {known.userName ? `, als ${known.userName}` : ''}
                      </span>
                    </span>
                  </motion.button>
                  <button
                    type="button"
                    aria-label={`${known.name} vergessen`}
                    className="h-10 shrink-0 rounded-full px-3 text-[14px] font-semibold text-[var(--st-text-2)] hover:text-[var(--sn-danger)]"
                    onClick={() => {
                      setLeaving(known);
                    }}
                  >
                    Entfernen
                  </button>
                </motion.li>
              ))}
            </AnimatePresence>
          </motion.ul>
        ) : null}

        <motion.form {...rise(0.3)} onSubmit={submit} className="mt-8">
          <label htmlFor="address" className="sr-only">
            Adresse deines Servers
          </label>
          <div className="flex items-center gap-2 rounded-[18px] bg-[var(--st-fill)] p-1.5 ring-1 ring-[var(--st-hairline)] transition-shadow duration-300 focus-within:ring-2 focus-within:ring-[var(--st-accent)]">
            <input
              id="address"
              ref={inputRef}
              autoFocus={knownServers.length === 0}
              value={address}
              onChange={(event) => {
                setAddress(event.target.value);
                setPulse((value) => value + 1);
                setProblem(null);
              }}
              placeholder="192.168.1.20:3000"
              autoComplete="off"
              spellCheck={false}
              className="h-12 min-w-0 flex-1 bg-transparent px-4 text-[17px] text-[var(--st-text)] placeholder:text-[var(--st-text-3)]"
              style={{ outline: 'none' }}
            />
            <motion.button
              type="submit"
              disabled={address.trim() === '' || busy !== null}
              whileTap={{ scale: 0.95 }}
              className="h-12 rounded-[13px] bg-[var(--st-text)] px-5 text-[15px] font-semibold text-[var(--st-bg)] transition-opacity disabled:opacity-35"
            >
              {busy === 'connect' ? 'Verbinde …' : 'Verbinden'}
            </motion.button>
          </div>
        </motion.form>

        <div aria-live="polite" className="min-h-[76px] pt-4">
          <AnimatePresence mode="wait">
            {problem ? (
              <motion.p
                key={problem}
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: [10, -7, 4, 0] }}
                exit={{ opacity: 0 }}
                className="text-[14.5px] leading-snug text-[var(--sn-danger)]"
              >
                {problem}
              </motion.p>
            ) : found?.length === 0 ? (
              <motion.p
                key="none"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="text-[14.5px] leading-snug text-[var(--st-text-2)]"
              >
                Auf Port 3000 antwortet hier kein Sonora. Hat dein Server einen
                anderen Port, gib die Adresse oben ein.
              </motion.p>
            ) : null}
          </AnimatePresence>
        </div>

        <motion.button
          {...rise(0.4)}
          type="button"
          disabled={busy !== null}
          onClick={() => {
            void search();
          }}
          className="text-[15px] font-semibold text-[var(--st-accent)] underline-offset-4 hover:underline disabled:opacity-50"
        >
          {busy === 'search' ? 'Suche läuft …' : 'Server im Heimnetz suchen'}
        </motion.button>

        <motion.button
          {...rise(0.5)}
          type="button"
          disabled={busy !== null}
          onClick={() => {
            void useThisPc();
          }}
          whileHover="over"
          whileTap={{ scale: 0.98 }}
          className="group mt-8 flex w-full items-center gap-5 border-t border-[var(--st-hairline)] pt-7 text-left disabled:opacity-50"
        >
          <span
            aria-hidden="true"
            className="relative h-[62px] w-[74px] shrink-0"
          >
            <motion.span
              className="absolute left-[11px] top-0 h-[52px] w-[52px]"
              variants={{ over: { y: -14 } }}
              transition={SPRING.bouncy}
            >
              <span className="kf-disc" data-spinning="true" />
            </motion.span>
            <span
              className="kf-front"
              style={{ width: 74, height: 38, borderRadius: 7 }}
            />
          </span>
          <span>
            <span className="block text-[17px] font-semibold">
              {hasLocalMusic
                ? 'Zurück zur Musik auf diesem Rechner'
                : 'Ohne Server starten'}
            </span>
            <span className="block text-[14.5px] leading-snug text-[var(--st-text-2)]">
              {hasLocalMusic
                ? 'Deine Ordner und Playlists sind noch da.'
                : 'Wähle deinen Musikordner. Alles bleibt auf diesem Rechner.'}
            </span>
          </span>
        </motion.button>
      </div>

      <div className="relative order-1 mx-auto aspect-square w-full max-w-[min(420px,48vh)] lg:order-2 lg:max-w-[min(760px,86vh)]">
        <Sonar mood={mood} pulse={pulse} />
        <motion.img
          src={logoDataUrl(logo)}
          alt=""
          draggable={false}
          initial={{ scale: 0, rotate: -90 }}
          animate={{
            scale: busy ? [1, 1.07, 1] : 1,
            rotate: 0,
          }}
          transition={
            busy
              ? { duration: 1.1, repeat: Infinity, ease: 'easeInOut' }
              : { ...SPRING.bouncy, delay: 0.15 }
          }
          className="absolute left-1/2 top-1/2 -ml-[8%] -mt-[8%] w-[16%] rounded-[24%] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.8)]"
        />
        <AnimatePresence>
          {(found ?? []).slice(0, 5).map((server, index) => {
            const spot = sonarSpot(index);
            return (
              <motion.button
                key={server.origin}
                type="button"
                className="cn-found"
                style={{
                  left: `${String(spot.x * 100)}%`,
                  top: `${String(spot.y * 100)}%`,
                  x: '-50%',
                  y: '-50%',
                }}
                initial={{ opacity: 0, scale: 0 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0 }}
                whileHover={{ scale: 1.1 }}
                whileTap={{ scale: 0.94 }}
                transition={{ ...SPRING.bouncy, delay: index * 0.12 }}
                onClick={() => {
                  setAddress(server.origin);
                  void connect(server.origin);
                }}
              >
                <span className="cn-record" />
                <span className="rounded-full bg-[var(--st-glass-strong)] px-3 py-1 text-[13px] font-semibold">
                  {server.name}
                  <span className="ml-1.5 font-normal text-[var(--st-text-2)]">
                    {new URL(server.origin).hostname}
                  </span>
                </span>
              </motion.button>
            );
          })}
        </AnimatePresence>
      </div>
      <ConfirmDialog
        open={leaving !== null}
        title={`„${leaving?.name ?? 'Server'}“ entfernen?`}
        description="Die App vergisst Adresse und Anmeldung und löscht den Koffer dazu von diesem Rechner. Auf dem Server ändert sich nichts."
        confirmLabel="Entfernen"
        onCancel={() => {
          setLeaving(null);
        }}
        onConfirm={() => {
          const origin = leaving?.origin;
          setLeaving(null);
          void callDesktop('servers/remove', { origin }).catch(() => {
            setProblem('Das hat nicht geklappt.');
          });
        }}
      />
    </motion.section>
  );
}
