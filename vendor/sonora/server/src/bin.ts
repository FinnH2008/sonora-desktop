import { parseEnvConfig } from '@sonora/core';
import { startSonora } from './runtime.js';
import { isSupervised, RESTART_EXIT_CODE, supervise } from './supervisor.js';

const PATIENCE_MS = 10_000;

async function main(): Promise<void> {
  let isClosing = false;

  /** A hanging connection must not keep the server from going down. */
  async function closeRuntime(exitCodeWhenStuck: number): Promise<boolean> {
    isClosing = true;
    const timer = setTimeout(() => {
      runtime.app.log.error('Forced exit after graceful shutdown timeout');
      process.exit(exitCodeWhenStuck);
    }, PATIENCE_MS);
    timer.unref();
    const isClean = await runtime.close();
    clearTimeout(timer);
    return isClean;
  }

  async function restart(): Promise<void> {
    if (isClosing) return;
    runtime.app.log.info('Restarting to bring back a backup');
    await closeRuntime(RESTART_EXIT_CODE);
    if (isSupervised()) process.exit(RESTART_EXIT_CODE);
    process.off('SIGINT', closeGracefully).off('SIGTERM', closeGracefully);
    // From here on this process only looks after the new one.
    process.on('uncaughtException', () => undefined);
    const args = [...process.execArgv, ...process.argv.slice(1)];
    process.exit(await supervise(process.execPath, args));
  }

  function closeGracefully(signal: NodeJS.Signals): void {
    if (isClosing) return;
    runtime.app.log.info({ signal }, 'Shutting down server');
    void closeRuntime(1).then((isClean) => {
      process.exit(isClean ? 0 : 1);
    });
  }

  const runtime = await startSonora(parseEnvConfig(process.env), {
    restart: () => void restart(),
  });
  process.on('SIGINT', closeGracefully).on('SIGTERM', closeGracefully);
}

main().catch((err: unknown) => {
  process.stderr.write(
    `Fatal startup error: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(1);
});
