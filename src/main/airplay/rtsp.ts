import { createHash, randomBytes } from 'node:crypto';
import net from 'node:net';
import { DesktopError } from '../errors.js';

const TIMEOUT_MS = 8000;

export interface RtspResponse {
  status: number;
  headers: Map<string, string>;
  body: Buffer;
}

/** Verschlüsselt den Steuerkanal, sobald sich beide Seiten geeinigt haben. */
export interface ChannelCipher {
  encrypt: (data: Buffer) => Buffer;
  /** Gibt zurück, was schon vollständig ist, und merkt sich den Rest. */
  decrypt: (data: Buffer) => Buffer;
}

function md5(value: string): string {
  return createHash('md5').update(value).digest('hex');
}

/** Ein Steuerkanal zu einem Lautsprecher; Anfragen laufen nacheinander. */
export class RtspClient {
  readonly instance = randomBytes(8).toString('hex').toUpperCase();
  private readonly activeRemote = String(randomBytes(4).readUInt32BE());
  private sequence = 0;
  private buffer: Buffer = Buffer.alloc(0);
  private cipher: ChannelCipher | null = null;
  private waiting: {
    resolve: (response: RtspResponse) => void;
    reject: (error: Error) => void;
  } | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private challenge: { realm: string; nonce: string } | null = null;
  private failure: Error | null = null;

  private constructor(
    private readonly socket: net.Socket,
    private readonly password: string | null,
    private readonly onClose: () => void,
  ) {
    socket.setNoDelay(true);
    socket.on('data', (data) => {
      try {
        this.buffer = Buffer.concat([
          this.buffer,
          this.cipher ? this.cipher.decrypt(data) : data,
        ]);
        this.read();
      } catch (error) {
        this.fail(error instanceof Error ? error : new Error(String(error)));
        socket.destroy();
      }
    });
    socket.on('error', (error) => {
      this.fail(error);
    });
    socket.on('close', () => {
      this.fail(new Error('Verbindung geschlossen'));
      this.onClose();
    });
  }

  static connect(
    host: string,
    port: number,
    password: string | null,
    onClose: () => void,
  ): Promise<RtspClient> {
    return new Promise((resolve, reject) => {
      const socket = net.connect({ host, port, timeout: TIMEOUT_MS });
      const fail = () => {
        socket.destroy();
        reject(
          new DesktopError(
            'SPEAKER_GONE',
            'Der Lautsprecher antwortet nicht.',
            502,
          ),
        );
      };
      socket.once('error', fail);
      socket.once('timeout', fail);
      socket.once('connect', () => {
        socket.off('error', fail);
        socket.off('timeout', fail);
        socket.setTimeout(0);
        resolve(new RtspClient(socket, password, onClose));
      });
    });
  }

  get localAddress(): string {
    return (this.socket.localAddress ?? '0.0.0.0').replace(/^::ffff:/, '');
  }

  get remoteAddress(): string {
    return (this.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
  }

  secure(cipher: ChannelCipher): void {
    this.cipher = cipher;
  }

  close(): void {
    this.socket.destroy();
  }

  /** Schickt eine Anfrage und meldet sich mit Passwort an, wenn es nötig ist. */
  request(
    method: string,
    uri: string,
    headers: Record<string, string> = {},
    body: Buffer | null = null,
  ): Promise<RtspResponse> {
    const run = async () => {
      let response = await this.exchange(method, uri, headers, body);
      if (response.status !== 401) return response;
      const asked = response.headers.get('www-authenticate') ?? '';
      const realm = /realm="([^"]*)"/.exec(asked)?.[1];
      const nonce = /nonce="([^"]*)"/.exec(asked)?.[1];
      if (realm === undefined || !nonce || this.password === null) {
        return response;
      }
      this.challenge = { realm, nonce };
      response = await this.exchange(method, uri, headers, body);
      return response;
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private authorization(method: string, uri: string): Record<string, string> {
    if (!this.challenge || this.password === null) return {};
    const { realm, nonce } = this.challenge;
    const own = md5(`iTunes:${realm}:${this.password}`);
    const response = md5(`${own}:${nonce}:${md5(`${method}:${uri}`)}`);
    return {
      Authorization: `Digest username="iTunes", realm="${realm}", nonce="${nonce}", uri="${uri}", response="${response}"`,
    };
  }

  private exchange(
    method: string,
    uri: string,
    headers: Record<string, string>,
    body: Buffer | null,
  ): Promise<RtspResponse> {
    if (this.failure) return Promise.reject(this.failure);
    this.sequence += 1;
    const lines = Object.entries({
      CSeq: String(this.sequence),
      'User-Agent': 'AirPlay/550.10',
      'Client-Instance': this.instance,
      'DACP-ID': this.instance,
      'Active-Remote': this.activeRemote,
      ...this.authorization(method, uri),
      ...headers,
      ...(body ? { 'Content-Length': String(body.length) } : {}),
    }).map(([name, value]) => `${name}: ${value}`);
    const head = Buffer.from(
      `${method} ${uri} RTSP/1.0\r\n${lines.join('\r\n')}\r\n\r\n`,
    );
    const message = body ? Buffer.concat([head, body]) : head;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.fail(new Error(`${method}: keine Antwort`));
        this.socket.destroy();
      }, TIMEOUT_MS);
      this.waiting = {
        resolve: (response) => {
          clearTimeout(timer);
          resolve(response);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
      this.socket.write(this.cipher ? this.cipher.encrypt(message) : message);
    });
  }

  private read(): void {
    const split = this.buffer.indexOf('\r\n\r\n');
    if (split < 0) return;
    const [first = '', ...lines] = this.buffer
      .toString('utf8', 0, split)
      .split('\r\n');
    const headers = new Map(
      lines.map((line) => {
        const at = line.indexOf(':');
        return [line.slice(0, at).toLowerCase(), line.slice(at + 1).trim()];
      }),
    );
    const length = Number(headers.get('content-length') ?? 0) || 0;
    const end = split + 4 + length;
    if (this.buffer.length < end) return;
    const body = Buffer.from(this.buffer.subarray(split + 4, end));
    this.buffer = this.buffer.subarray(end);
    const { waiting } = this;
    this.waiting = null;
    waiting?.resolve({
      status: Number(/^RTSP\/1\.\d (\d+)/.exec(first)?.[1] ?? 0),
      headers,
      body,
    });
  }

  private fail(error: Error): void {
    this.failure ??= error;
    const { waiting } = this;
    this.waiting = null;
    waiting?.reject(error);
  }
}
