import { spawn } from 'node:child_process';

/** Exit code of a supervised server that wants to be started again. */
export const RESTART_EXIT_CODE = 75;
const SUPERVISED_FLAG = 'SONORA_SUPERVISED';

export const isSupervised = (): boolean =>
  process.env[SUPERVISED_FLAG] === 'true';

/**
 * Runs the server in a fresh process and starts it again whenever it asks for
 * that; resolves with its final exit code. Starting it anew in here would leave
 * unfinished work of the old one behind, which then trips over a closed
 * database. Leaving the restart to Docker would need a restart policy that not
 * every container has.
 */
export async function supervise(
  command: string,
  args: readonly string[],
): Promise<number> {
  for (;;) {
    const child = spawn(command, args, {
      shell: false,
      stdio: 'inherit',
      env: { ...process.env, [SUPERVISED_FLAG]: 'true' },
    });
    const forward = (signal: NodeJS.Signals) => child.kill(signal);
    process.on('SIGINT', forward).on('SIGTERM', forward);
    const code = await new Promise<number>((resolve) => {
      child.once('error', () => {
        resolve(1);
      });
      child.once('exit', (exitCode) => {
        resolve(exitCode ?? 1);
      });
    });
    process.off('SIGINT', forward).off('SIGTERM', forward);
    if (code !== RESTART_EXIT_CODE) return code;
  }
}
