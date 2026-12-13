#!/usr/bin/env node

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../dist/', import.meta.url)).replace(/[\\/]+$/, '');
const port = Number(process.argv[2] ?? process.env.PORT ?? 4173);
const host = process.env.HOST ?? '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.exe': 'application/octet-stream',
};

async function resolveFile(pathname) {
  const relative = decodeURIComponent(pathname).replace(/^\/+/, '');
  let target = normalize(join(root, relative || 'index.html'));
  if (target !== root && !target.startsWith(`${root}${sep}`)) {
    return null;
  }
  try {
    const info = await stat(target);
    if (info.isDirectory()) {
      target = join(target, 'index.html');
    }
    return target;
  } catch {
    if (!extname(target)) {
      const fallback = join(target, 'index.html');
      try {
        const info = await stat(fallback);
        return info.isFile() ? fallback : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const file = await resolveFile(url.pathname);
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self'; img-src 'self' data:; connect-src 'self' http://127.0.0.1:8788 https:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  };

  if (!file) {
    try {
      const notFound = await readFile(join(root, '404.html'));
      response.writeHead(404, { ...headers, 'Content-Type': MIME['.html'] });
      response.end(notFound);
    } catch {
      response.writeHead(404, headers);
      response.end('not found');
    }
    return;
  }

  try {
    const body = await readFile(file);
    response.writeHead(200, {
      ...headers,
      'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': extname(file) === '.html' ? 'no-cache' : 'public, max-age=3600',
    });
    response.end(body);
  } catch {
    response.writeHead(500, headers);
    response.end('server error');
  }
});

server.listen(port, host, () => {
  console.log(`DingBanTongShi website: http://${host}:${port}`);
});
