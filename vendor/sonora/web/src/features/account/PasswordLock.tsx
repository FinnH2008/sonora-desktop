import './account.css';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { type FormEvent, useState } from 'react';
import { type PublicUserDto, sonoraApi } from '../../client.js';
import { Button, FormAlert } from '../../design-system/components.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import {
  evaluatePasswordStrength,
  suggestPassword,
} from '../../utils/passwordStrength.js';
import { PasswordField } from '../setup/SetupParts.js';
import { CopyButton, SecretCode } from './SecretParts.js';
import { describeSignedOut } from './account-model.js';

const PINS = [0, 1, 2, 3, 4];

/**
 * Ein Stiftschloss mit Fenster. Jeder Stift, der auf der Linie steht, ist ein
 * Punkt Sicherheit; beim Sichern fällt der Bügel zu und der Kern dreht sich.
 */
function PinLock({ score, isOpen }: { score: number; isOpen: boolean }) {
  const reduceMotion = useReducedMotion() ?? false;
  const spring = reduceMotion ? { duration: 0 } : SPRING.bouncy;
  return (
    <svg viewBox="0 0 132 168" aria-hidden="true" className="pin-lock">
      <motion.path
        d="M36 84V46a30 30 0 0 1 60 0v38"
        fill="none"
        stroke="var(--st-text-2)"
        strokeWidth="13"
        strokeLinecap="round"
        initial={false}
        animate={{ y: isOpen ? -16 : 0 }}
        transition={spring}
      />
      <motion.g
        initial={false}
        animate={{ y: isOpen ? 0 : [0, 5, 0] }}
        transition={reduceMotion ? { duration: 0 } : { duration: 0.32 }}
      >
        <rect
          x="12"
          y="72"
          width="108"
          height="90"
          rx="24"
          fill="var(--st-accent)"
        />
        <rect x="26" y="88" width="80" height="58" rx="13" fill="#00000052" />
        <path
          d="M26 122h80"
          stroke="#ffffff66"
          strokeWidth="2"
          strokeDasharray="4 5"
        />
        {PINS.map((pin) => {
          const isSet = !isOpen || pin < score;
          return (
            <motion.rect
              key={pin}
              x={33 + pin * 14}
              y="93"
              width="9"
              height="28"
              rx="4.5"
              fill="#fff"
              initial={false}
              animate={{ y: isSet ? 0 : 18, opacity: isSet ? 1 : 0.5 }}
              transition={
                reduceMotion
                  ? { duration: 0 }
                  : { ...SPRING.bouncy, delay: staggerDelay(pin, 0.045) }
              }
            />
          );
        })}
      </motion.g>
    </svg>
  );
}

/** Passwort ändern, mit Bestätigung durch das jetzige. */
export function PasswordLock({ user }: { user: PublicUserDto }) {
  const [isOpen, setIsOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [isRevealed, setIsRevealed] = useState(false);
  const [suggested, setSuggested] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  function close() {
    setIsOpen(false);
    setCurrent('');
    setNext('');
    setSuggested(null);
    setIsRevealed(false);
    setError(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!current) {
      setError('Gib zuerst dein jetziges Passwort ein.');
      return;
    }
    if (next.length < 8) {
      setError('Das neue Passwort braucht mindestens 8 Zeichen.');
      return;
    }
    setIsBusy(true);
    setError(null);
    try {
      const { signedOutDevices } = await sonoraApi.changePassword({
        currentPassword: current,
        newPassword: next,
      });
      close();
      triggerHapticFeedback(24);
      setDone(describeSignedOut(signedOutDevices));
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : 'Das Passwort wurde nicht geändert.',
      );
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <div className="lock-stage">
      <PinLock
        score={next ? evaluatePasswordStrength(next).score : 0}
        isOpen={isOpen}
      />
      <AnimatePresence mode="popLayout" initial={false}>
        {isOpen ? (
          <motion.form
            key="form"
            noValidate
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            transition={SPRING.soft}
            onSubmit={(event) => {
              void submit(event);
            }}
            className="w-full max-w-[460px] space-y-4"
          >
            {/* Damit Passwortmanager wissen, zu welchem Konto es gehört. */}
            <input
              type="text"
              name="username"
              autoComplete="username"
              value={user.username}
              readOnly
              hidden
            />
            <PasswordField
              label="Jetziges Passwort"
              value={current}
              onChange={setCurrent}
              autoComplete="current-password"
              placeholder="Damit nur du es ändern kannst"
              revealed={isRevealed}
              onRevealedChange={setIsRevealed}
            />
            <PasswordField
              label="Neues Passwort"
              value={next}
              onChange={(value) => {
                setNext(value);
                setSuggested(null);
              }}
              autoComplete="new-password"
              placeholder="Mindestens 8 Zeichen"
              showStrength
              revealed={isRevealed}
              onRevealedChange={setIsRevealed}
            />
            <AnimatePresence mode="popLayout" initial={false}>
              {suggested ? (
                <motion.div
                  key="suggested"
                  initial={{ opacity: 0, scale: 0.94 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0 }}
                  transition={SPRING.bouncy}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-3xl bg-[var(--st-accent-soft)] p-5"
                >
                  <SecretCode text={suggested} />
                  <CopyButton
                    text={suggested}
                    ariaLabel="Neues Passwort kopieren"
                  />
                </motion.div>
              ) : (
                <motion.button
                  key="suggest"
                  type="button"
                  exit={{ opacity: 0 }}
                  onClick={() => {
                    const password = suggestPassword();
                    setNext(password);
                    setSuggested(password);
                  }}
                  className="sn-filter-pill"
                >
                  Passwort vorschlagen
                </motion.button>
              )}
            </AnimatePresence>
            {error ? <FormAlert message={error} /> : null}
            <div className="flex flex-wrap gap-2.5">
              <Button type="submit" disabled={isBusy}>
                {isBusy ? 'Wird gesichert' : 'Sichern'}
              </Button>
              <Button type="button" variant="ghost" onClick={close}>
                Abbrechen
              </Button>
            </div>
          </motion.form>
        ) : (
          <motion.div
            key="closed"
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            transition={SPRING.soft}
            className="space-y-4"
          >
            <p role="status" className="max-w-[44ch] text-[17px] font-medium">
              {done ??
                'Beim Ändern bleibst du hier angemeldet. Alle anderen Geräte fragen danach nach dem neuen Passwort.'}
            </p>
            <Button
              variant="secondary"
              onClick={() => {
                setDone(null);
                setIsOpen(true);
              }}
            >
              Passwort ändern
            </Button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
