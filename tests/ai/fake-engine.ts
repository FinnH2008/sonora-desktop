import { spawn } from 'node:child_process';
import path from 'node:path';
import type { LaunchLlamaFrom } from '../../src/main/ai/own-ai.js';

const fake = path.join(import.meta.dirname, 'fake-llama.mjs');

export interface FakeEngine {
  launch: LaunchLlamaFrom;
  /** Jeder Start mit seinen Schaltern. */
  readonly starts: { program: string | null; args: string[] }[];
  alive: number;
}

export function fakeEngine(env: Record<string, string> = {}): FakeEngine {
  const engine: FakeEngine = {
    starts: [],
    alive: 0,
    launch: (program) => (args, key, onExit) => {
      engine.starts.push({ program, args });
      engine.alive += 1;
      const child = spawn(process.execPath, [fake, ...args], {
        env: {
          ...process.env,
          FAKE_LLAMA_DELAY: '20',
          ...env,
          LLAMA_API_KEY: key,
        },
        stdio: 'inherit',
      });
      child.on('exit', () => {
        engine.alive -= 1;
        onExit();
      });
      return {
        kill: () => {
          child.kill();
        },
      };
    },
  };
  return engine;
}
