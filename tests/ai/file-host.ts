import { createHash } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { PinnedFile } from '../../src/main/ai/sources.js';

/** Ein Downloadserver, der Leitungen abreißen lassen kann. */
export class FileHost {
  readonly files = new Map<string, Buffer>();
  readonly ranges: (string | null)[] = [];
  /** Bricht so viele Antworten nach dem halben Rest ab. */
  cuts = 0;
  /** Pause zwischen zwei Stücken, damit ein Test dazwischenkommt. */
  pauseMs = 0;
  private readonly server = http.createServer((request, response) => {
    void this.answer(request, response);
  });

  async start(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.server.listen(0, '127.0.0.1', resolve);
    });
  }

  close(): void {
    this.server.closeAllConnections();
    this.server.close();
  }

  put(name: string, content: Buffer): PinnedFile {
    this.files.set(`/${name}`, content);
    const { port } = this.server.address() as AddressInfo;
    return {
      url: `http://127.0.0.1:${String(port)}/${name}`,
      bytes: content.length,
      sha256: createHash('sha256').update(content).digest('hex'),
    };
  }

  private async answer(
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ): Promise<void> {
    const content = this.files.get(request.url ?? '');
    const range = request.headers.range ?? null;
    this.ranges.push(range);
    if (!content) {
      response.writeHead(404).end();
      return;
    }
    const start = Number(/^bytes=(\d+)-$/.exec(range ?? '')?.[1] ?? 0);
    const rest = content.subarray(start);
    response.writeHead(range ? 206 : 200, {
      'content-length': String(rest.length),
    });
    const isCut = this.cuts > 0;
    if (isCut) this.cuts -= 1;
    const end = isCut ? Math.ceil(rest.length / 2) : rest.length;
    const step = Math.max(1, Math.ceil(content.length / 40));
    for (let at = 0; at < end; at += step) {
      if (response.destroyed) return;
      response.write(rest.subarray(at, Math.min(end, at + step)));
      if (this.pauseMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.pauseMs));
      }
    }
    if (isCut) {
      setTimeout(() => {
        response.destroy();
      }, 20);
    } else response.end();
  }
}
