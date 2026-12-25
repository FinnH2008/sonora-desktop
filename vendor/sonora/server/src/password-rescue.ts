import type { EnvConfig } from '@sonora/core';
import type { SonoraRepositories } from '@sonora/db';
import {
  generateReadablePassword,
  hashPasswordArgon2id,
  PRODUCTION_ARGON2ID_PARAMS,
  TEST_ARGON2ID_PARAMS,
} from './crypto.js';

const DONE_KEY = 'security.password_rescue_done_for';

/**
 * The way back in when nobody knows a password any more. Whoever may set
 * environment variables owns the server, so `RESET_PASSWORD_FOR` is enough.
 * It works once: a container that restarts with the variable still set must not
 * change the password again. Removing the variable arms it for the next time.
 */
export function rescuePassword(
  config: EnvConfig,
  repos: SonoraRepositories,
  print: (text: string) => void,
): void {
  const username = config.RESET_PASSWORD_FOR;
  if (!username) {
    repos.settings.deleteSetting(DONE_KEY);
    return;
  }
  const doneFor = repos.settings
    .listSettings()
    .find(({ key }) => key === DONE_KEY)?.value;
  if (doneFor === username) {
    print(
      box([
        `Das Passwort für „${username}“ wurde schon neu gesetzt.`,
        'Die Variable RESET_PASSWORD_FOR kannst du wieder entfernen.',
      ]),
    );
    return;
  }
  const accounts = repos.users.listUsers();
  const user = accounts.find(
    (account) => account.username.toLowerCase() === username.toLowerCase(),
  );
  if (!user) {
    print(
      box([
        `RESET_PASSWORD_FOR: Ein Konto „${username}“ gibt es nicht.`,
        `Vorhanden: ${accounts.map((account) => account.username).join(', ') || 'noch keines'}`,
      ]),
    );
    return;
  }
  const password = generateReadablePassword();
  repos.users.setPassword(
    user.id,
    hashPasswordArgon2id(
      password,
      config.NODE_ENV === 'test'
        ? TEST_ARGON2ID_PARAMS
        : PRODUCTION_ARGON2ID_PARAMS,
    ),
  );
  repos.users.setUserActive(user.id, true);
  repos.sessions.revokeSessionsForUser(user.id);
  repos.settings.setSetting(DONE_KEY, username);
  repos.auditLog.append({
    action: 'admin.user_password_reset',
    targetType: 'user',
    targetId: user.id,
    metadata: { username: user.username },
  });
  print(
    box([
      `Neues Passwort für „${user.username}“:`,
      '',
      `    ${password}`,
      '',
      'Melde dich damit an und ändere es unter „Konto“.',
      'Danach die Variable RESET_PASSWORD_FOR wieder entfernen.',
    ]),
  );
}

/** Stands out between the JSON lines of the log. */
function box(lines: readonly string[]): string {
  const rule = '='.repeat(64);
  return `\n${rule}\n${lines.map((line) => `  ${line}`.trimEnd()).join('\n')}\n${rule}\n\n`;
}
