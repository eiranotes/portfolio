// 로컬 확인용 모의 서버: public/을 띄우고 /api 로 Code.gs(메모리 시트)를 돌린다.
//   node preorder/tools/mock-server.mjs [--port 8790] [--now 2026-12-18T10:00:00+09:00] [--seed 390]
//   → http://localhost:8790/preorder/?api=/api
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGas } from './gas-harness.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith('--') ? [...a, [v.slice(2), all[i + 1]]] : a), []));
const port = Number(args.port || 8790);
const fixed = args.now ? Date.parse(args.now) : Date.parse('2026-12-18T10:00:00+09:00');
const started = Date.now();
const gas = loadGas({ now: () => fixed + (Date.now() - started) });
const root = fileURLToPath(new URL('../../public/', import.meta.url));

for (let i = 0; i < Number(args.seed || 0); i++) {
  gas.call({ action: 'order', name: '테스트', phone: '0109' + String(1000000 + i).slice(-7), qty: 1, pickup: '2026-12-24', agree: true, proxyKey: gas.proxyKey, clientIp: '10.9.' + (i >> 8) + '.' + (i & 255) });
}

const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.webp': 'image/webp', '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api') {
    let body = '';
    for await (const chunk of req) body += chunk;
    // 운영에서는 주문이 Cloudflare Worker를 거쳐 PROXY_KEY·clientIp가 붙는다. 모의 서버가 그 역할을 한다.
    const parsed = JSON.parse(body || '{}');
    if (parsed.action === 'order') Object.assign(parsed, { proxyKey: gas.proxyKey, clientIp: req.socket.remoteAddress || '127.0.0.1' });
    const out = req.method === 'POST' ? gas.call(parsed) : gas.call({ action: 'info' });
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(out));
  }
  let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  if (path.endsWith('/')) path += 'index.html';
  try {
    const data = await readFile(join(root, path));
    res.writeHead(200, { 'content-type': types[extname(path)] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404).end('not found');
  }
}).listen(port, () => console.log(`mock preorder: http://localhost:${port}/preorder/?api=/api  (now=${new Date(fixed).toISOString()})`));
