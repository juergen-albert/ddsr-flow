#!/usr/bin/env node
// Serves the test repository (dev/bundle-repo/repo) over HTTP: node dev/bundle-repo/serve.mjs [port] [dir].
// Static files only, with Access-Control-Allow-Origin (a browser app may read the repository too, §4).
import { createReadStream, existsSync, statSync } from 'node:fs';
import http from 'node:http';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const port = Number(process.argv[2] ?? 18940);
const root = resolve(process.argv[3] ?? join(dirname(fileURLToPath(import.meta.url)), 'repo'));
const TYPES = { '.json': 'application/json', '.js': 'text/javascript', '.ecore': 'application/xml', '.sig': 'text/plain', '.pub': 'text/plain' };

http.createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  const file = join(root, path);
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
  createReadStream(file).pipe(res);
}).listen(port, '127.0.0.1', () => console.log(`test repository ${root} on http://127.0.0.1:${port}/`));
