// 선주문 주문 접수 앞단 (Cloudflare Worker).
// Apps Script 웹 앱은 요청 IP를 알 수 없어서, 주문(action: 'order')만 이 Worker를 거치게 한다.
// Worker는 Cloudflare가 확인한 접속 IP(CF-Connecting-IP)와 비밀 키(PROXY_KEY)를 붙여 Apps Script(GAS_URL)로 넘기고,
// Apps Script가 키를 확인한 뒤 IP당 주문 수를 센다. 조회·남은 수량 확인은 지금처럼 Apps Script로 바로 간다.
// 배포: preorder/README.md '주문 앞단(Worker)'.

const MAX_BODY = 4096;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400'
};

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}
const bad = (status = 400) => json({ ok: false, error: 'bad_request', message: '잘못된 요청입니다.' }, status);

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (request.method !== 'POST') return bad(405);
    if (!env.GAS_URL || !env.PROXY_KEY) return json({ ok: false, error: 'not_ready', message: '주문 접수 준비 중입니다. 잠시 후 다시 시도해 주세요.' }, 503);

    const text = await request.text();
    if (text.length > MAX_BODY) return bad(413);
    let body;
    try { body = JSON.parse(text); } catch { return bad(); }
    if (!body || typeof body !== 'object' || Array.isArray(body) || body.action !== 'order') return bad();

    // 손님이 보낸 proxyKey·clientIp는 덮어쓴다.
    const forward = { ...body, proxyKey: env.PROXY_KEY, clientIp: request.headers.get('CF-Connecting-IP') || '' };
    try {
      const res = await fetch(env.GAS_URL, { method: 'POST', body: JSON.stringify(forward), redirect: 'follow' });
      const out = await res.text();
      JSON.parse(out); // Apps Script가 JSON이 아닌 오류 화면을 주면 아래로
      return new Response(out, { headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
    } catch {
      return json({ ok: false, error: 'network', message: '연결이 잠시 불안정합니다. 다시 눌러 주세요.' }, 502);
    }
  }
};
