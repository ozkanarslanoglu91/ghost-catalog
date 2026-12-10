import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sampleDataModule } from './scripts/sample-data.mjs';

const project = fileURLToPath(new URL('.', import.meta.url));
const host = process.env.HOST || '0.0.0.0';
const port = Number(process.env.PORT ?? 3000);
const types = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.zip': 'application/zip',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon'
}));

function assetPath(pathname) {
  if (pathname === '/') return join(project, 'public', 'index.html');
  if (pathname === '/catalog.json') return join(project, 'catalog.json');
  const parts = pathname.slice(1).split('/');
  if (!parts.every(part => /^[a-z0-9_-][a-z0-9_.-]*$/i.test(part))) return null;
  return parts[0] === 'images' ? join(project, ...parts) : join(project, 'public', ...parts);
}

const server = createServer(async (request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  } catch {
    response.writeHead(400).end();
    return;
  }
  const file = assetPath(pathname);
  if (!file) {
    response.writeHead(404).end();
    return;
  }
  try {
    const content = pathname === '/sample-data.js'
      ? Buffer.from(await sampleDataModule())
      : await readFile(file);
    response.writeHead(200, {
      'Content-Type': types.get(extname(file).toLowerCase()) ?? 'application/octet-stream',
      'Content-Length': content.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    response.end(request.method === 'HEAD' ? undefined : content);
  } catch (error) {
    const missing = ['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code);
    response.writeHead(missing ? 404 : 500).end();
  }
});

server.listen(port, host, () => {
  console.log(`Ghost Catalog at http://${host}:${server.address().port}/`);
});
