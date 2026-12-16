// 선주문 부하 테스트 (테스트 모드 전용, 12/17 21시 전까지만 서버가 받는다).
//   node preorder/tools/load-test.mjs --orders 80 --info 150 [--spread 0] [--via worker]
// 21시 정각처럼 주문(--orders)과 남은 수량 확인(--info)을 한꺼번에(--spread 초 안에 흩어) 보낸다.
// 기본은 Worker 대신 PROXY_KEY와 문서용 IP(198.18.x.x, 주문마다 다름)를 붙여 Apps Script로 바로 보낸다(서버 처리량만 잼).
// --via worker: 실제 손님처럼 Worker로 보낸다(재시도·캐시 포함). Worker는 테스트 모드 + X-Proxy-Key일 때만 loadIp를 IP로 쓴다.
// 주문은 테스트 탭(테스트_주문)에만 들어간다. 실제 주문 탭은 건드리지 않는다.
import { readFileSync } from 'node:fs';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith('--') ? [...a, [v.slice(2), all[i + 1]]] : a), []));
const local = JSON.parse(readFileSync(new URL('../.admin.local.json', import.meta.url), 'utf8'));
const config = readFileSync(new URL('../../public/preorder/config.js', import.meta.url), 'utf8');
const API = config.match(/api: '([^']+)'/)[1];
const WORKER = config.match(/orderApi: '([^']+)'/)[1];
const VIA_WORKER = args.via === 'worker';
const ORDERS = Number(args.orders ?? 80);
const INFO = Number(args.info ?? 150);
const SPREAD = Number(args.spread ?? 0) * 1000;
if (!local.proxyKey) throw new Error('preorder/.admin.local.json에 proxyKey가 없습니다.');

const run = Date.now().toString().slice(-4);
const post = async (body) => {
  const t0 = performance.now();
  try {
    let payload = { test: true, ...body }, url = API, headers = {};
    if (VIA_WORKER) {
      url = WORKER;
      if (body.action === 'order') { const { proxyKey, clientIp, ...rest } = payload; payload = { ...rest, loadIp: clientIp }; headers = { 'X-Proxy-Key': local.proxyKey }; }
    }
    const res = await fetch(url, { method: 'POST', body: JSON.stringify(payload), headers, redirect: 'follow' });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = { ok: false, error: 'http_' + res.status, message: text.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) }; }
    return { ms: performance.now() - t0, ...json };
  } catch (err) {
    return { ms: performance.now() - t0, ok: false, error: 'network', message: String(err.message || err) };
  }
};
const later = (fn) => new Promise((resolve) => setTimeout(() => resolve(fn()), SPREAD ? Math.random() * SPREAD : 0));

const probe = await post({ action: 'info' });
if (!probe.ok) throw new Error('테스트 모드를 쓸 수 없습니다: ' + (probe.message || probe.error));

const jobs = [];
for (let i = 0; i < ORDERS; i++) {
  jobs.push(later(() => post({ action: 'order', name: '부하테스트', phone: `010-8${run.slice(1)}-${String(10000 + i).slice(-4)}`, qty: 1 + (i % 3), pickup: '2026-12-24', agree: true, proxyKey: local.proxyKey, clientIp: `198.18.${i >> 8}.${i & 255}` }).then((r) => ({ kind: 'order', ...r }))));
}
for (let i = 0; i < INFO; i++) jobs.push(later(() => post({ action: 'info' }).then((r) => ({ kind: 'info', ...r }))));
const started = performance.now();
const results = await Promise.all(jobs);
const wall = performance.now() - started;

const pct = (list, p) => (list.length ? Math.round(list.slice().sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(p * list.length))]) : 0);
for (const kind of ['order', 'info']) {
  const list = results.filter((r) => r.kind === kind);
  if (!list.length) continue;
  const by = {};
  for (const r of list) by[r.ok ? 'ok' : r.error] = (by[r.ok ? 'ok' : r.error] || 0) + 1;
  const ms = list.map((r) => r.ms);
  console.log(`${kind}: ${list.length}건 ${JSON.stringify(by)} · 응답 p50 ${pct(ms, 0.5)}ms p95 ${pct(ms, 0.95)}ms 최대 ${pct(ms, 1)}ms`);
  const sample = list.find((r) => !r.ok);
  if (sample) console.log(`  실패 예: ${sample.error} ${sample.message || ''}`);
}
const numbers = results.filter((r) => r.kind === 'order' && r.ok).map((r) => r.order.number);
console.log(`전체 ${Math.round(wall)}ms · 접수번호 ${numbers.length ? numbers[0] + ' … ' + numbers.at(-1) : '-'} · 번호 중복 ${numbers.length - new Set(numbers).size}건 (run ${run})`);
