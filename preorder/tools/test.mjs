// 선주문 백엔드 테스트: node --test preorder/tools/test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadGas } from './gas-harness.mjs';

const OPEN = Date.parse('2026-12-18T10:00:00+09:00');
let clock = OPEN;
const fresh = () => { clock = OPEN; return loadGas({ now: () => clock }); };
const order = (g, over = {}) => g.call({ action: 'order', name: '홍길동', phone: '010-1234-5678', qty: 1, pickup: '2026-12-24', agree: true, ...over });
let phoneSeq = 0;
const nextPhone = () => '0109' + String(1000000 + ++phoneSeq).slice(-7);

test('page config.js matches Code.gs CONFIG', () => {
  const g = fresh();
  const ctx = { window: {} };
  vm.runInNewContext(readFileSync(new URL('../../public/preorder/config.js', import.meta.url), 'utf8'), ctx);
  const page = JSON.parse(JSON.stringify(ctx.window.PREORDER_CONFIG));
  assert.equal(page.price, g.config.PRICE);
  assert.equal(page.cap, g.config.CAP);
  assert.equal(page.maxPerPerson, g.config.MAX_PER_PERSON);
  assert.equal(page.opensAt, g.config.OPENS_AT);
  assert.equal(page.closesAt, g.config.CLOSES_AT);
  assert.equal(page.cancelUntil, g.config.CANCEL_UNTIL);
  assert.equal(page.booth, g.config.BOOTH);
  assert.deepEqual(page.contact, g.config.CONTACT);
  assert.deepEqual(page.pickupDates, g.config.PICKUP_DATES);
  assert.deepEqual(page.bank, g.config.BANK);
  const html = readFileSync(new URL('../../public/preorder/index.html', import.meta.url), 'utf8');
  for (const d of g.config.PICKUP_DATES) assert.ok(html.includes(`value="${d.value}"`), d.value);
});

test('pickup dates fall on the labelled weekdays', () => {
  const g = fresh();
  const days = ['일', '월', '화', '수', '목', '금', '토'];
  for (const d of g.config.PICKUP_DATES) {
    const wd = days[new Date(d.value + 'T12:00:00+09:00').getUTCDay()];
    assert.ok(d.label.includes(`(${wd})`), d.label);
  }
});

test('order window: before 12/17 21:00 KST and from 12/20 21:00 KST orders are refused', () => {
  const g = fresh();
  clock = Date.parse('2026-12-17T20:59:59+09:00');
  assert.equal(g.call({ action: 'info' }).phase, 'before');
  const early = order(g);
  assert.equal(early.error, 'not_open');
  assert.match(early.message, /12월 17일\(목\) 21시/);
  clock = Date.parse('2026-12-17T21:00:00+09:00');
  assert.equal(g.call({ action: 'info' }).phase, 'open');
  assert.equal(order(g).ok, true);
  clock = Date.parse('2026-12-20T20:59:59+09:00');
  assert.equal(order(g, { phone: nextPhone() }).ok, true);
  clock = Date.parse('2026-12-20T21:00:00+09:00');
  assert.equal(order(g, { phone: nextPhone() }).error, 'closed');
  assert.equal(g.call({ action: 'info' }).phase, 'closed');
  const after = g.call({ action: 'lookup', number: '001_홍길동' }).order;
  assert.equal(after.editable, false, 'qty/pickup changes end with the order period');
  assert.equal(after.cancellable, true, 'cancelling stays open until Tuesday');
  assert.equal(g.call({ action: 'update', number: '001_홍길동', phone: '01012345678', qty: 2, pickup: '2026-12-24' }).error, 'closed');
});

test('page texts show the order period from CONFIG (KST)', () => {
  const g = fresh();
  const kst = (iso) => {
    const d = new Date(Date.parse(iso) + 9 * 3600e3);
    return { m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), w: '일월화수목금토'[d.getUTCDay()] };
  };
  const o = kst(g.config.OPENS_AT), c = kst(g.config.CLOSES_AT);
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const html = read('../../public/preorder/index.html');
  const js = read('../../public/preorder/preorder.js');
  const gs = read('../apps-script/Code.gs');
  assert.ok(html.includes(`<strong>${o.m}.${o.d} (${o.w}) ${o.h}시 시작</strong>`), 'facts box: opening');
  assert.ok(html.includes(`<span>${c.m}.${c.d} (${c.w}) ${c.h}시 마감</span>`), 'facts box: closing');
  assert.ok(html.includes(`주문 기간(${c.m}월 ${c.d}일 ${c.h}시까지)`), 'notes: change deadline');
  assert.ok(js.includes(`선주문은 ${o.m}월 ${o.d}일(${o.w}) ${o.h}시에 열립니다`), 'before-opening note');
  assert.ok(js.includes(`'${o.m}월 ${o.d}일 ${o.h}시에 열립니다'`), 'locked button label');
  assert.ok(gs.includes(`선주문은 ${o.m}월 ${o.d}일(${o.w}) ${o.h}시에 시작합니다`), 'server not_open message');
});

test('order issues 001_이름, amount, waiting status, sheet row', () => {
  const g = fresh();
  const r = order(g, { qty: 2, pickup: '2026-12-26' });
  assert.equal(r.ok, true);
  assert.equal(r.order.number, '001_홍길동');
  assert.equal(r.order.amount, 71000);
  assert.equal(r.order.status, '입금대기');
  assert.equal(r.order.statusLabel, '주문완료 · 입금대기');
  assert.equal(r.order.pickup, '12월 26일 (토)');
  assert.equal(r.order.phoneMasked, '010-****-5678');
  assert.deepEqual(r.order.bank, { name: '토스뱅크', holder: '이유미', account: '1000-1578-2888' });
  assert.equal(r.remaining, 398);
  const row = g.orders()[0];
  assert.deepEqual(row.slice(0, 8), ['001_홍길동', 1, '홍길동', '010-1234-5678', 2, '12월 26일 (토)', 71000, '입금대기']);
  const r2 = order(g, { name: '김 아델', phone: '01011112222' });
  assert.equal(r2.order.number, '002_김 아델');
});

test('one active order per phone number, any formatting', () => {
  const g = fresh();
  order(g);
  assert.equal(order(g, { name: '다른사람', phone: '01012345678' }).error, 'duplicate');
});

test('input validation', () => {
  const g = fresh();
  assert.equal(order(g, { qty: 4 }).error, 'qty');
  assert.equal(order(g, { qty: 0 }).error, 'qty');
  assert.equal(order(g, { qty: 1.5 }).error, 'qty');
  assert.equal(order(g, { pickup: '2026-12-28' }).error, 'pickup');
  assert.equal(order(g, { name: '=HYPERLINK("x")' }).error, 'name');
  assert.equal(order(g, { name: '  ' }).error, 'name');
  assert.equal(order(g, { name: '홍_길동' }).error, 'name');
  assert.equal(order(g, { phone: '02-123-4567' }).error, 'phone');
  assert.equal(order(g, { agree: false }).error, 'agree');
  assert.equal(order(g, { website: 'spam' }).error, 'rejected');
  assert.equal(g.orders().length, 0);
});

test('400-set cap counts sets in time order; cancelled sets are released', () => {
  const g = fresh();
  for (let i = 0; i < 133; i++) assert.equal(order(g, { name: '손님', phone: nextPhone(), qty: 3 }).ok, true);
  assert.equal(g.call({ action: 'info' }).remaining, 1);
  const over = order(g, { phone: nextPhone(), qty: 2 });
  assert.equal(over.error, 'over');
  assert.match(over.message, /1세트/);
  const last = order(g, { name: '마지막', phone: nextPhone(), qty: 1 });
  assert.equal(last.ok, true);
  assert.equal(last.order.number, '134_마지막');
  assert.equal(order(g, { phone: nextPhone() }).error, 'soldout');
  const p = g.orders()[0][3];
  const cancelled = g.call({ action: 'cancel', number: '001_손님', phone: p });
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.remaining, 3, 'cancel response counts the released sets once');
  assert.equal(g.call({ action: 'info' }).remaining, 3);
  const again = order(g, { name: '새손님', phone: nextPhone(), qty: 3 });
  assert.equal(again.order.number, '135_새손님', 'sequence numbers are never reused');
});

test('lookup by number or name+phone; wrong details are not found', () => {
  const g = fresh();
  order(g);
  assert.equal(g.call({ action: 'lookup', number: '001_홍길동' }).order.number, '001_홍길동');
  assert.equal(g.call({ action: 'lookup', number: '1 홍길동' }).ok, true);
  assert.equal(g.call({ action: 'lookup', number: '001' }).error, 'not_found');
  assert.equal(g.call({ action: 'lookup', number: '001_김철수' }).error, 'not_found');
  const byPerson = g.call({ action: 'lookup', name: '홍길동', phone: '01012345678' });
  assert.equal(byPerson.order.number, '001_홍길동');
  assert.equal(byPerson.order.editable, true);
  assert.equal(JSON.stringify(byPerson).includes('1234-5678'), false, 'full phone never returned');
  assert.equal(g.call({ action: 'lookup', name: '홍길동', phone: '01099998888' }).error, 'not_found');
});

test('lookup by person prefers the active order over a cancelled one', () => {
  const g = fresh();
  order(g);
  g.call({ action: 'cancel', number: '001_홍길동', phone: '010-1234-5678' });
  order(g, { qty: 3 });
  const r = g.call({ action: 'lookup', name: '홍길동', phone: '010-1234-5678' });
  assert.equal(r.order.number, '002_홍길동');
});

test('update needs number + phone, respects cap and per-person max', () => {
  const g = fresh();
  order(g);
  assert.equal(g.call({ action: 'update', number: '001_홍길동', phone: '01000000000', qty: 2, pickup: '2026-12-25' }).error, 'not_found');
  assert.equal(g.call({ action: 'update', number: '001_홍길동', phone: '01012345678', qty: 4, pickup: '2026-12-25' }).error, 'qty');
  const r = g.call({ action: 'update', number: '001_홍길동', phone: '01012345678', qty: 3, pickup: '2026-12-27' });
  assert.equal(r.ok, true);
  assert.equal(r.order.amount, 106500);
  assert.equal(r.order.pickup, '12월 27일 (일)');
  assert.equal(r.remaining, 397);
  const row = g.orders()[0];
  assert.deepEqual([row[4], row[5], row[6]], [3, '12월 27일 (일)', 106500]);
  assert.ok(row[9] instanceof Date, 'updatedAt set');
});

test('paid and cancelled orders cannot be changed; after close lookup is read-only', () => {
  const g = fresh();
  order(g);
  order(g, { name: '이몽룡', phone: '01022223333' });
  g.call({ action: 'adminSetStatus', key: g.adminKey, number: '001', status: '입금완료' });
  assert.equal(g.call({ action: 'update', number: '001_홍길동', phone: '01012345678', qty: 2, pickup: '2026-12-24' }).error, 'paid');
  assert.equal(g.call({ action: 'cancel', number: '001_홍길동', phone: '01012345678' }).error, 'paid');
  const paid = g.call({ action: 'lookup', number: '001_홍길동' }).order;
  assert.equal(paid.statusLabel, '입금완료');
  assert.equal(paid.editable, false);
  assert.ok(paid.paidAt);
  g.call({ action: 'cancel', number: '002_이몽룡', phone: '01022223333' });
  assert.equal(g.call({ action: 'cancel', number: '002_이몽룡', phone: '01022223333' }).error, 'cancelled');
  order(g, { name: '성춘향', phone: '01033334444' });
  order(g, { name: '변학도', phone: '01044445555' });
  clock = Date.parse('2026-12-21T09:00:00+09:00');
  const after = g.call({ action: 'lookup', number: '003_성춘향' }).order;
  assert.equal(after.editable, false, 'qty/pickup only during the order period');
  assert.equal(after.cancellable, true, 'unpaid orders can still be cancelled until Tuesday');
  assert.equal(g.call({ action: 'update', number: '003_성춘향', phone: '01033334444', qty: 2, pickup: '2026-12-24' }).error, 'closed');
  assert.equal(g.call({ action: 'cancel', number: '003_성춘향', phone: '01033334444' }).ok, true);
  clock = Date.parse('2026-12-22T23:59:59+09:00');
  assert.equal(g.call({ action: 'lookup', number: '004_변학도' }).order.cancellable, true);
  clock = Date.parse('2026-12-23T00:00:00+09:00');
  assert.equal(g.call({ action: 'lookup', number: '004_변학도' }).order.cancellable, false);
  const late = g.call({ action: 'cancel', number: '004_변학도', phone: '01044445555' });
  assert.equal(late.error, 'cancel_closed');
  assert.match(late.message, /open\.kakao\.com\/o\/sC38OMbd/);
});

test('paid orders: cancel request with refund account until Tuesday, then owner finishes the refund', () => {
  const g = fresh();
  order(g, { qty: 2 });
  order(g, { name: '이몽룡', phone: '01022223333' });
  const req = (over = {}) => g.call({ action: 'requestCancel', number: '001_홍길동', phone: '010-1234-5678', refundBank: '국민은행', refundAccount: '123456-01-234567', refundHolder: '홍길동', ...over });
  assert.equal(req().error, 'waiting', 'unpaid orders use plain cancel');
  g.call({ action: 'adminSetStatus', key: g.adminKey, number: '001', status: '입금완료' });
  assert.equal(g.call({ action: 'lookup', number: '001_홍길동' }).order.refundable, true);
  assert.equal(req({ refundAccount: '12' }).error, 'refund_account');
  assert.equal(req({ refundAccount: '-1234567890' }).error, 'refund_account');
  assert.equal(req({ refundBank: '' }).error, 'refund_bank');
  assert.equal(req({ refundHolder: '=SUM(1)' }).error, 'refund_holder');
  assert.equal(req({ phone: '01099999999' }).error, 'not_found');
  const ok = req();
  assert.equal(ok.ok, true);
  assert.equal(ok.order.status, '취소요청');
  assert.equal(ok.order.statusLabel, '취소 요청 · 환불 대기');
  assert.equal(ok.order.refund, '국민은행 ****4567 (홍길동)');
  assert.ok(ok.order.requestedAt, 'request time shown right away');
  assert.equal(JSON.stringify(ok).includes('123456-01'), false, 'full account never returned');
  const row = g.orders()[0];
  assert.deepEqual([row[7], row[13], row[14], row[15]], ['취소요청', '국민은행', '123456-01-234567', '홍길동']);
  assert.ok(row[12] instanceof Date);
  assert.equal(req().error, 'requested');
  assert.equal(g.call({ action: 'info' }).remaining, 397, 'requested sets stay counted until the owner cancels');
  const admin = g.call({ action: 'adminOrders', key: g.adminKey }).orders[0];
  assert.equal(admin.refund, '국민은행 123456-01-234567 홍길동');
  const dep = g.call({ action: 'adminDeposits', key: g.adminKey, rows: [{ at: 'x', name: '001_홍길동', amount: 71000 }] });
  assert.equal(dep.results[0].result, '확인 필요: 취소 요청된 주문');
  g.call({ action: 'adminSetStatus', key: g.adminKey, number: '001', status: '취소' });
  assert.equal(g.call({ action: 'lookup', number: '001_홍길동' }).order.statusLabel, '취소됨 · 환불 완료');
  assert.equal(g.call({ action: 'info' }).remaining, 399);
  g.call({ action: 'adminSetStatus', key: g.adminKey, number: '002', status: '입금완료' });
  clock = Date.parse('2026-12-23T00:00:00+09:00');
  assert.equal(g.call({ action: 'lookup', number: '002_이몽룡' }).order.refundable, false);
  assert.equal(g.call({ action: 'requestCancel', number: '002_이몽룡', phone: '01022223333', refundBank: '국민', refundAccount: '12345678', refundHolder: '이몽룡' }).error, 'cancel_closed');
});

test('selfTest runs on temporary sheets and removes them', () => {
  const g = fresh();
  order(g);
  const log = g.run('selfTest()');
  assert.equal(log.at(-1), 'ALL PASS', log.join('\n'));
  assert.deepEqual([...g.ss.sheets.keys()].sort(), ['입금내역', '주문']);
  assert.equal(g.orders().length, 1, 'real order sheet untouched');
});

test('admin actions require the key', () => {
  const g = fresh();
  assert.equal(g.call({ action: 'adminOrders' }).error, 'forbidden');
  assert.equal(g.call({ action: 'adminOrders', key: 'wrong' }).error, 'forbidden');
  assert.equal(g.call({ action: 'adminDeposits', rows: [] }).error, 'forbidden');
  assert.equal(g.call({ action: 'adminOrders', key: g.adminKey }).ok, true);
  const weak = loadGas({ now: () => OPEN, adminKey: 'short' });
  assert.equal(weak.call({ action: 'adminOrders', key: 'short' }).error, 'forbidden');
});

test('deposit matching: number, name+amount, mismatches stay for review, re-import is idempotent', () => {
  const g = fresh();
  order(g, { qty: 2 });                                            // 001_홍길동 71,000
  order(g, { name: '이몽룡', phone: '01022223333' });               // 002_이몽룡 35,500
  order(g, { name: '성춘향', phone: '01033334444', qty: 3 });       // 003_성춘향 106,500
  order(g, { name: '김철수', phone: '01044445555' });               // 004_김철수
  order(g, { name: '김철수', phone: '01055556666' });               // 005_김철수 (동명이인)
  order(g, { name: '박영희', phone: '01066667777' });               // 006_박영희
  const rows = [
    { at: '2026-12-18 20:01', name: '001_홍길동', amount: '71,000' },
    { at: '2026-12-18 20:02', name: '이몽룡', amount: 35500 },
    { at: '2026-12-18 20:03', name: '003성춘', amount: 35500 },      // 금액 다름
    { at: '2026-12-18 20:04', name: '김철수', amount: 35500 },       // 동명이인
    { at: '2026-12-18 20:05', name: '모르는사람', amount: 35500 },
    { at: '2026-12-18 20:06', name: '6', amount: 35500 }             // 순번만
  ];
  const r = g.call({ action: 'adminDeposits', key: g.adminKey, rows });
  assert.equal(r.ok, true);
  assert.equal(r.added, 6);
  assert.equal(r.applied, 3);
  assert.equal(r.review, 3);
  const by = Object.fromEntries(r.results.map((x) => [x.name, x]));
  assert.equal(by['001_홍길동'].result, '자동 매칭 (번호)');
  assert.equal(by['이몽룡'].result, '자동 매칭 (이름·금액)');
  assert.match(by['003성춘'].result, /^확인 필요: 금액 다름/);
  assert.equal(by['김철수'].result, '확인 필요: 후보 여러 건');
  assert.equal(by['김철수'].number, '004_김철수, 005_김철수');
  assert.equal(by['모르는사람'].result, '확인 필요: 맞는 주문 없음');
  assert.equal(by['6'].number, '006_박영희');
  const status = Object.fromEntries(g.orders().map((o) => [o[0], o[7]]));
  assert.deepEqual(status, { '001_홍길동': '입금완료', '002_이몽룡': '입금완료', '003_성춘향': '입금대기', '004_김철수': '입금대기', '005_김철수': '입금대기', '006_박영희': '입금완료' });
  assert.match(g.orders()[0][11], /2026-12-18 20:01 · 001_홍길동 · 71,000원/);

  // 같은 내역을 다시 보내도 늘지 않고, 이미 처리된 행은 다시 매칭하지 않는다.
  const again = g.call({ action: 'adminDeposits', key: g.adminKey, rows });
  assert.equal(again.added, 0);
  assert.equal(again.applied, 0);
  assert.equal(again.review, 3);
  assert.equal(g.deposits().length, 6);

  // 수동 주문번호를 적고 다시 돌리면 확정된다.
  const sheet = g.ss.getSheetByName('입금내역');
  sheet.set(5, 4, '005');   // 김철수 행(시트 5행) → 005
  const manual = g.call({ action: 'adminDeposits', key: g.adminKey, rows: [] });
  assert.equal(manual.applied, 1);
  assert.equal(g.orders()[4][7], '입금완료');

  // 같은 주문으로 또 들어온 입금은 중복으로 표시만 한다.
  const dup = g.call({ action: 'adminDeposits', key: g.adminKey, rows: [{ at: '2026-12-19 19:00', name: '001_홍길동', amount: 71000 }] });
  assert.equal(dup.applied, 0);
  assert.match(dup.results.at(-1).result, /이미 입금완료/);
});

test('deposit names that look like formulas are stored as text', () => {
  const g = fresh();
  g.call({ action: 'adminDeposits', key: g.adminKey, rows: [{ at: 'x', name: '=IMPORTXML("a")', amount: 1 }] });
  assert.equal(g.deposits()[0][1], "'=IMPORTXML(\"a\")");
});

test('onEdit fills paid time when status is set to 입금완료 by hand', () => {
  const g = fresh();
  order(g);
  const sheet = g.ss.getSheetByName('주문');
  sheet.set(2, 8, '입금완료');
  g.run(`onEdit({ range: SpreadsheetApp.getActiveSpreadsheet().getSheetByName('주문').getRange(2, 8), value: '입금완료' })`);
  assert.ok(g.orders()[0][10], 'paidAt filled');
});

test('변경기록: one line per change in the last column, same row, no new rows', () => {
  const g = fresh();
  order(g, { qty: 3 });
  const log = () => String(g.orders()[0][17]).split('\n');
  assert.deepEqual(log(), ['12/18 10:00 접수 3세트 · 12/24(목) 수령']);
  clock += 60_000;
  g.call({ action: 'update', number: '001_홍길동', phone: '010-1234-5678', qty: 1, pickup: '2026-12-25' });
  g.call({ action: 'update', number: '001_홍길동', phone: '010-1234-5678', qty: 1, pickup: '2026-12-25' });
  assert.deepEqual(log().slice(1), ['12/18 10:01 수정 개수 3→1세트', '12/18 10:01 수정 수령일 12/24(목)→12/25(금)'], 'one changed field per line');
  assert.equal(log().length, 3, 'unchanged update leaves no line');
  g.call({ action: 'adminDeposits', key: g.adminKey, rows: [{ at: '12/18 20:00', name: '001 홍길동', amount: 35500 }] });
  assert.equal(log()[3], '12/18 10:01 입금 확인 35,500원 · 자동 매칭 (번호)');
  g.call({ action: 'requestCancel', number: '001_홍길동', phone: '010-1234-5678', refundBank: '국민은행', refundAccount: '123456-01-234567', refundHolder: '홍길동' });
  g.call({ action: 'adminSetStatus', key: g.adminKey, number: '001', status: '취소', note: '환불 완료' });
  assert.deepEqual(log().slice(4).map((l) => l.slice(12)), ['취소 요청 · 환불 계좌 입력', '상태 취소요청→취소 (관리 도구) · 환불 완료']);
  assert.equal(g.orders().length, 1, 'still one row');
  assert.equal(JSON.stringify(g.call({ action: 'lookup', number: '001_홍길동' })).includes('접수 3세트'), false, 'log is sheet-only');
  // 시트에서 손으로 고친 칸
  const sheet = g.ss.getSheetByName('주문');
  sheet.set(2, 8, '입금완료');
  g.run(`onEdit({ range: SpreadsheetApp.getActiveSpreadsheet().getSheetByName('주문').getRange(2, 8), value: '입금완료', oldValue: '취소' })`);
  assert.equal(log().at(-1).slice(12), '시트 수정 상태 취소→입금완료');
  const before = log().length;
  g.run(`onEdit({ range: SpreadsheetApp.getActiveSpreadsheet().getSheetByName('주문').getRange(2, 17), value: '메모', oldValue: '' })`);
  g.run(`onEdit({ range: SpreadsheetApp.getActiveSpreadsheet().getSheetByName('주문').getRange(2, 18), value: 'x' })`);
  assert.equal(log().length, before, 'memo and the log column itself are not logged');
  // 열 너비: 머리글 수만큼, 변경기록이 가장 넓다
  assert.equal(Object.keys(sheet.widths).length, 18);
  assert.equal(sheet.widths[18], 340);
});

test('existing sheets get the new 변경기록 header without touching data', () => {
  const g = fresh();
  order(g);
  const sheet = g.ss.getSheetByName('주문');
  sheet.data[0].length = 17; // 열 추가 전 머리글
  sheet.data[0][16] = '메모 (손으로 고침)';
  g.call({ action: 'adminSetup', key: g.adminKey });
  assert.equal(sheet.data[0][17], '변경기록');
  assert.equal(sheet.data[0][16], '메모 (손으로 고침)', 'existing headers kept');
  assert.equal(g.orders()[0][0], '001_홍길동');
  assert.equal(g.call({ action: 'adminSetup' }).error, 'forbidden');
});

test('doPost/doGet wrap JSON', () => {
  const g = fresh();
  const post = g.run(`doPost({ postData: { contents: '{"action":"info"}' } })`);
  assert.equal(JSON.parse(post.content).remaining, 400);
  assert.equal(JSON.parse(g.run(`doPost({ postData: { contents: 'nope' } })`).content).error, 'bad_json');
  assert.equal(JSON.parse(g.run(`doGet({ parameter: {} })`).content).ok, true);
});

test('admin parseDeposits reads bank CSV/TSV by header names and drops withdrawals', async () => {
  const { parseDeposits } = await import('./admin.mjs');
  const csv = '토스뱅크 거래내역\n거래 일시,적요,거래 유형,거래 금액,거래 후 잔액\n2026.12.18 20:01:02,001_홍길동,입금,"71,000","171,000"\n2026.12.18 20:05:00,카드대금,출금,"-10,000","161,000"\n';
  assert.deepEqual(parseDeposits(csv), [{ at: '2026.12.18 20:01:02', name: '001_홍길동', amount: 71000 }]);
  const tsv = '날짜\t시간\t입금자명\t입금액\t출금액\n2026-12-18\t20:02\t이몽룡\t35,500\t0\n2026-12-18\t20:03\t\t0\t5,000\n';
  assert.deepEqual(parseDeposits(tsv), [{ at: '2026-12-18 20:02', name: '이몽룡', amount: 35500 }]);
});

test('pasting into 입금내역 runs matching; half-typed rows wait', () => {
  const g = fresh();
  order(g);
  const sheet = g.ss.getSheetByName('입금내역');
  const edit = (r, c) => g.run(`onEdit({ range: SpreadsheetApp.getActiveSpreadsheet().getSheetByName('입금내역').getRange(${r}, ${c}) })`);
  sheet.set(2, 2, '001_홍길동');
  edit(2, 2);
  assert.equal(g.deposits()[0][5] || '', '', 'no amount yet → untouched');
  sheet.set(2, 3, 35500);
  edit(2, 3);
  assert.equal(g.deposits()[0][5], '자동 매칭 (번호)');
  assert.equal(g.orders()[0][7], '입금완료');
});

test('test mode (?test=1) works before opening on separate tabs and stops at 12/17 21:00', () => {
  const g = fresh();
  clock = Date.parse('2026-12-15T12:00:00+09:00');
  assert.equal(order(g).error, 'not_open');
  const t = order(g, { test: true, qty: 2 });
  assert.equal(t.ok, true);
  assert.equal(t.order.number, '001_홍길동');
  assert.equal(g.call({ action: 'info', test: true }).phase, 'open');
  assert.equal(g.call({ action: 'info', test: true }).remaining, 398);
  assert.equal(g.call({ action: 'info' }).remaining, 400, 'real tabs untouched');
  assert.equal(g.orders().length, 0);
  assert.equal(g.ss.getSheetByName('테스트_주문').data.length, 2);
  assert.equal(g.call({ action: 'lookup', number: '001_홍길동' }).error, 'not_found', 'test orders are not visible without test flag');
  assert.equal(g.call({ action: 'lookup', number: '001_홍길동', test: true }).order.cancellable, true);
  g.call({ action: 'adminSetStatus', key: g.adminKey, number: '001', status: '입금완료', test: true });
  assert.equal(g.call({ action: 'requestCancel', test: true, number: '001_홍길동', phone: '01012345678', refundBank: '국민', refundAccount: '12345678', refundHolder: '홍길동' }).ok, true);
  // 테스트 입금내역 붙여 넣기도 테스트 탭에서 매칭
  order(g, { test: true, name: '이몽룡', phone: '01022223333' });
  const dep = g.ss.getSheetByName('테스트_입금내역');
  dep.set(2, 2, '002_이몽룡'); dep.set(2, 3, 35500);
  g.run(`onEdit({ range: SpreadsheetApp.getActiveSpreadsheet().getSheetByName('테스트_입금내역').getRange(2, 3) })`);
  assert.equal(g.ss.getSheetByName('테스트_주문').data[2][7], '입금완료');
  assert.equal(g.run('SHEET_ORDERS'), '주문', 'sheet names restored');
  clock = Date.parse('2026-12-17T20:59:59+09:00');
  assert.equal(g.call({ action: 'info', test: true }).ok, true, 'still usable just before the real opening');
  clock = Date.parse('2026-12-17T21:00:00+09:00');
  const stopped = order(g, { test: true, phone: '01055556666' });
  assert.equal(stopped.error, 'test_closed');
  assert.match(stopped.message, /12월 17일\(목\) 21시/);
});
