// 선주문 앞단 (Cloudflare Worker). 배포: preorder/README.md '주문 앞단(Worker)'.
//
// - 주문(action: 'order'): Apps Script 웹 앱은 요청 IP를 알 수 없어서, Worker가 Cloudflare가 확인한 접속 IP
//   (CF-Connecting-IP)와 비밀 키(PROXY_KEY)를 붙여 넘긴다. Apps Script가 키를 확인하고 IP당 주문 수를 센다.
//   Apps Script가 'busy'(잠금 대기 초과)나 "동시에 너무 많은 스크립트" 오류 화면을 주면 주문이 만들어지기 전이므로
//   잠시 뒤 다시 보낸다(최대 RETRY_FOR_MS). 손님은 다시 누르지 않고 기다리기만 한다.
// - 남은 수량 확인(action: 'info'): 몇 초 동안 캐시해 열려 있는 페이지 수와 상관없이 Apps Script에는 가끔만 묻는다.
// - 조회·수정·취소는 받지 않는다(페이지가 Apps Script로 바로 보낸다).

const MAX_BODY = 4096;
const RETRY_FOR_MS = 60000;
const INFO_TTL_S = 10;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400'
};
const JSON_HEADERS = { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: JSON_HEADERS });
}
const bad = (status = 400) => json({ ok: false, error: 'bad_request', message: '잘못된 요청입니다.' }, status);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Apps Script에 보내고 JSON으로 돌려준다. JSON이 아니면(구글 오류 화면) null. */
async function callGas(env, body) {
  const res = await fetch(env.GAS_URL, { method: 'POST', body: JSON.stringify(body), redirect: 'follow' });
  const text = await res.text();
  try { return JSON.parse(text); } catch { return null; }
}

async function order(env, body, ip) {
  const forward = { ...body, proxyKey: env.PROXY_KEY, clientIp: ip };
  const base = Number(env.RETRY_MS || 1000);
  const until = Date.now() + Number(env.RETRY_FOR_MS || RETRY_FOR_MS);
  let uncertain = false; // 오류 화면을 받은 적이 있으면 앞선 시도가 실제로 접수됐을 수도 있다
  let last = null;
  for (let attempt = 0; ; attempt++) {
    let out = null;
    try { out = await callGas(env, forward); } catch { out = null; }
    if (out && out.error === 'duplicate' && uncertain) {
      return { ok: false, error: 'maybe_placed', message: '주문이 이미 접수되었을 수 있습니다. ‘주문 조회’에서 이름과 전화번호로 확인해 주세요.' };
    }
    if (out && out.error !== 'busy') return out;
    if (!out) uncertain = true;
    last = out;
    if (Date.now() + base > until) break;
    await sleep(base * (1 + Math.random() * 2) * Math.min(3, 1 + attempt / 3));
  }
  return last && last.error === 'busy'
    ? last
    : { ok: false, error: 'network', message: '주문이 몰려 접수하지 못했습니다. 잠시 후 다시 눌러 주세요.' };
}

async function info(env, test) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const key = new Request(`https://preorder-cache.invalid/info?test=${test ? 1 : 0}`);
  const hit = cache && (await cache.match(key));
  if (hit) return new Response(hit.body, { headers: JSON_HEADERS });
  let out = null;
  try { out = await callGas(env, test ? { action: 'info', test: true } : { action: 'info' }); } catch { out = null; }
  if (!out) return json({ ok: false, error: 'network', message: '연결이 잠시 불안정합니다.' }, 502);
  const text = JSON.stringify(out);
  if (out.ok && cache) await cache.put(key, new Response(text, { headers: { 'Cache-Control': `max-age=${INFO_TTL_S}` } }));
  return new Response(text, { headers: JSON_HEADERS });
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (request.method !== 'POST') return bad(405);
    if (!env.GAS_URL || !env.PROXY_KEY) return json({ ok: false, error: 'not_ready', message: '주문 접수 준비 중입니다. 잠시 후 다시 시도해 주세요.' }, 503);

    const text = await request.text();
    if (text.length > MAX_BODY) return bad(413);
    let body;
    try { body = JSON.parse(text); } catch { return bad(); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return bad();

    if (body.action === 'info') return info(env, body.test === true);
    if (body.action !== 'order') return bad();

    let ip = request.headers.get('CF-Connecting-IP') || '';
    // 부하 테스트(preorder/tools/load-test.mjs): 테스트 모드이고 비밀 키를 아는 경우에만 IP를 바꿔 쓴다. 실제 주문에는 쓰이지 않는다.
    if (body.test === true && typeof body.loadIp === 'string' && request.headers.get('X-Proxy-Key') === env.PROXY_KEY) ip = body.loadIp;
    const { loadIp, ...clean } = body;
    return json(await order(env, clean, ip));
  }
};
