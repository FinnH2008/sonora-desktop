import fs from 'node:fs';
import path from 'node:path';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
};

const CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob: data:; connect-src 'self'; font-src 'self' data:; frame-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'self'";

/** Liefert die mitgebrachten Programmdateien, nie etwas außerhalb davon. */
export async function serveStatic(
  root: string,
  pathname: string,
): Promise<Response> {
  const relative = pathname === '/' ? 'index.html' : pathname.slice(1);
  const file = path.resolve(root, decodeURIComponent(relative));
  const type = MIME[path.extname(file)];
  if (!type || !file.startsWith(root + path.sep)) {
    return new Response(null, { status: 404 });
  }
  try {
    const data = new Uint8Array(await fs.promises.readFile(file));
    return new Response(data, {
      headers: {
        'content-type': type,
        'cache-control': pathname.startsWith('/assets/')
          ? 'public, max-age=31536000, immutable'
          : 'no-cache',
        'content-security-policy': CONTENT_SECURITY_POLICY,
        'x-content-type-options': 'nosniff',
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
