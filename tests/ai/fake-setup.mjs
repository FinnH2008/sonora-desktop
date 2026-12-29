/**
 * Stellt der App im Test eine KI hin: eine Engine, die Formulare ausfüllt, und
 * vier „Modelle“ von einem eigenen kleinen Server.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const IDS = ['qwen-4b', 'gemma-e2b', 'gemma-e4b', 'gemma-12b'];

/** Gibt die Datei für `SONORA_AI_TEST` und eine Bremse für die Leitung zurück. */
export async function offerFakeAi(directory, bytes = 4_000_000) {
  const line = { bytesPerSecond: 100_000_000, requests: [] };
  const server = http.createServer(async (request, response) => {
    const id = request.url.slice(1);
    const content = Buffer.alloc(bytes, id);
    const start = Number(
      /^bytes=(\d+)-$/.exec(request.headers.range ?? '')?.[1] ?? 0,
    );
    line.requests.push({ id, start });
    response.writeHead(start > 0 ? 206 : 200, {
      'content-length': String(bytes - start),
    });
    for (let at = start; at < bytes && !response.destroyed; at += 50_000) {
      response.write(content.subarray(at, Math.min(bytes, at + 50_000)));
      await new Promise((resolve) =>
        setTimeout(resolve, 50_000_000 / line.bytesPerSecond),
      );
    }
    response.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const pinned = (id) => ({
    url: `http://127.0.0.1:${String(port)}/${id}`,
    bytes,
    sha256: createHash('sha256').update(Buffer.alloc(bytes, id)).digest('hex'),
  });
  const file = path.join(directory, 'ki.json');
  fs.writeFileSync(
    file,
    JSON.stringify({
      engine: path.join(import.meta.dirname, 'fake-llama.mjs'),
      sources: {
        engine: { ...pinned('engine'), version: 'test' },
        models: Object.fromEntries(IDS.map((id) => [id, pinned(id)])),
      },
    }),
  );
  return {
    file,
    line,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
