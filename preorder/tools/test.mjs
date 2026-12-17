// 선주문 백엔드 테스트: node --test preorder/tools/test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadGas } from './gas-harness.mjs';

const OPEN = Date.parse('2026-12-18T10:00:00+09:00');
let clock = OPEN;
const fresh = () => { clock = OPEN; return loadGas({ now: () => clock }); };
// 운영 주문은 Worker가 proxyKey·clientIp를 붙인다. 테스트는 기본으로 호출마다 다른 IP를 쓴다(IP 제한 테스트는 직접 지정).
let ipSeq = 0;
const nextIp = () => { ipSeq++; return `10.${(ipSeq >> 16) & 255}.${(ipSeq >> 8) & 255}.${ipSeq & 255}`; };
const order = (g, over = {}) => g.call({ action: 'order', name: '홍길동', phone: '010-1234-5678', qty: 1, pickup: '2026-12-24', agree: true, proxyKey: g.proxyKey, clientIp: nextIp(), ...over });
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
  assert.match(page.orderApi, /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/, 'orders go through the Worker');
  const wrangler = readFileSync(new URL('../worker/wrangler.toml', import.meta.url), 'utf8');
  assert.ok(wrangler.includes(`GAS_URL = "${page.api}"`), 'Worker forwards to the same Apps Script deployment');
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
  assert.ok(html.includes(`개수는 입금 전, ${c.m}월 ${c.d}일(${c.w}) ${c.h}시 전까지`), 'notes: quantity deadline');
  const pickupEnd = kst(new Date(Date.parse(g.call({ action: 'info' }).pickupChangeUntil) - 1).toISOString());
  assert.ok(html.includes(`수령일은 입금 후에도 ${pickupEnd.m}월 ${pickupEnd.d}일(${pickupEnd.w})까지`), 'notes: pickup deadline');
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
  assert.equal(r.order.statusLabel, '접수완료 · 입금대기');
  assert.equal(r.order.pickup, '12월 26일 (토)');
  assert.equal(r.order.phoneMasked, '010-****-5678');
  assert.deepEqual(r.order.bank, { name: '토스뱅크', holder: '이유미', account: '1000-1578-2888' });
  assert.equal(g.config.CAP, 600, '재고 700개 중 600세트까지 받는다');
  assert.equal(r.remaining, g.config.CAP - 2);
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

test('set cap (CONFIG.CAP) counts sets in time order; cancelled sets are released', () => {
  const g = fresh();
  const full = Math.floor((g.config.CAP - 1) / 3);
  for (let i = 0; i < full; i++) assert.equal(order(g, { name: '손님', phone: nextPhone(), qty: 3 }).ok, true);
  let n = full;
  while (g.call({ action: 'info' }).remaining > 1) { assert.equal(order(g, { name: '손님', phone: nextPhone(), qty: 1 }).ok, true); n++; }
  assert.equal(g.call({ action: 'info' }).remaining, 1);
  const over = order(g, { phone: nextPhone(), qty: 2 });
  assert.equal(over.error, 'over');
  assert.match(over.message, /1세트/);
  const last = order(g, { name: '마지막', phone: nextPhone(), qty: 1 });
  assert.equal(last.ok, true);
  assert.equal(last.order.number, String(n + 1).padStart(3, '0') + '_마지막');
  const sold = order(g, { phone: nextPhone() });
  assert.equal(sold.error, 'soldout');
  assert.match(sold.message, new RegExp(g.config.CAP + '세트'));
  const p = g.orders()[0][3];
  const cancelled = g.call({ action: 'cancel', number: '001_손님', phone: p });
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.remaining, 3, 'cancel response counts the released sets once');
  assert.equal(g.call({ action: 'info' }).remaining, 3);
  const again = order(g, { name: '새손님', phone: nextPhone(), qty: 3 });
  assert.equal(again.order.number, String(n + 2).padStart(3, '0') + '_새손님', 'sequence numbers are never reused');
});

test('lookup by number or name+phone; wrong details are not found', () => {
  const g = fresh();
  order(g);
  const byNumber = g.call({ action: 'lookup', number: '001_홍길동' });
  assert.equal(byNumber.order.number, '001_홍길동');
  assert.equal(byNumber.order.phoneMasked, '', 'number-only lookup hides the phone (no 4-digit brute force)');
  assert.equal(g.call({ action: 'lookup', number: '1 홍길동' }).ok, true);
  assert.equal(g.call({ action: 'lookup', number: '001' }).error, 'not_found');
  assert.equal(g.call({ action: 'lookup', number: '001_김철수' }).error, 'not_found');
  const byPerson = g.call({ action: 'lookup', name: '홍길동', phone: '01012345678' });
  assert.equal(byPerson.order.number, '001_홍길동');
  assert.equal(byPerson.order.editable, true);
  assert.equal(byPerson.order.phoneMasked, '010-****-5678');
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
  assert.equal(r.remaining, g.config.CAP - 3);
  const row = g.orders()[0];
  assert.deepEqual([row[4], row[5], row[6]], [3, '12월 27일 (일)', 106500]);
  assert.ok(row[9] instanceof Date, 'updatedAt set');
});

test('paid or closed orders lock quantity, cancelled orders lock all changes', () => {
  const g = fresh();
  order(g);
  order(g, { name: '이몽룡', phone: '01022223333' });
  g.call({ action: 'adminSetStatus', key: g.adminKey, number: '001', status: '입금완료' });
  assert.equal(g.call({ action: 'update', number: '001_홍길동', phone: '01012345678', qty: 2, pickup: '2026-12-24' }).error, 'paid');
  assert.equal(g.call({ action: 'cancel', number: '001_홍길동', phone: '01012345678' }).error, 'paid');
  const paid = g.call({ action: 'lookup', number: '001_홍길동' }).order;
  assert.equal(paid.statusLabel, '입금완료');
  assert.equal(paid.editable, false);
  assert.equal(paid.pickupEditable, true);
  assert.ok(paid.paidAt);
  g.call({ action: 'cancel', number: '002_이몽룡', phone: '01022223333' });
  assert.equal(g.call({ action: 'cancel', number: '002_이몽룡', phone: '01022223333' }).error, 'cancelled');
  assert.equal(g.call({ action: 'lookup', number: '002_이몽룡' }).order.pickupEditable, false);
  assert.equal(g.call({ action: 'update', number: '002_이몽룡', phone: '01022223333', pickup: '2026-12-25' }).error, 'cancelled');
  order(g, { name: '성춘향', phone: '01033334444' });
  order(g, { name: '변학도', phone: '01044445555' });
  clock = Date.parse('2026-12-21T09:00:00+09:00');
  const after = g.call({ action: 'lookup', number: '003_성춘향' }).order;
  assert.equal(after.editable, false, 'quantity only during the order period');
  assert.equal(after.pickupEditable, true);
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

for (const paid of [false, true]) {
  test('pickup date only through Tuesday KST, ' + (paid ? 'paid' : 'waiting'), () => {
    const g = fresh();
    const number = order(g, { qty: 2 }).order.number;
    const lookup = () => g.call({ action: 'lookup', number }).order;
    const update = (over = {}) => g.call({ action: 'update', number, phone: '01012345678', pickup: '2026-12-26', ...over });
    if (paid) {
      g.call({ action: 'adminSetStatus', key: g.adminKey, number: '001', status: '입금완료' });
      assert.equal(update({ qty: 3 }).error, 'paid');
      assert.equal(lookup().pickup, '12월 24일 (목)');
      assert.equal(update({ pickup: '2026-12-25' }).order.status, '입금완료');
    }
    clock = Date.parse('2026-12-20T21:00:00+09:00');
    assert.equal(lookup().editable, false);
    assert.equal(lookup().pickupEditable, true);
    const before = [...g.orders()[0]];
    assert.equal(update({ qty: 1 }).error, paid ? 'paid' : 'closed');
    assert.equal(update({ phone: '01000000000' }).error, 'not_found');
    assert.equal(update({ pickup: '2026-12-23' }).error, 'pickup');
    assert.deepEqual([...g.orders()[0]], before);
    clock = Date.parse('2026-12-22T23:59:59.999+09:00');
    const changed = update();
    assert.equal(changed.order.pickup, '12월 26일 (토)');
    assert.equal(changed.remaining, g.config.CAP - 2);
    assert.equal(lookup().pickup, changed.order.pickup);
    const after = [...g.orders()[0]];
    const unchangedFields = row => row.filter((_, i) => ![5, 9, 17].includes(i));
    assert.deepEqual(unchangedFields(after), unchangedFields(before));
    assert.equal(after[9].getTime(), clock);
    assert.match(after[17].split('\n').at(-1), /수정 수령일 .*→12\/26\(토\)/);
    clock++;
    assert.equal(lookup().pickupEditable, false);
    assert.equal(update({ pickup: '2026-12-27' }).error, 'change_closed');
    assert.deepEqual([...g.orders()[0]], after);
  });
}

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
  assert.equal(ok.order.pickupEditable, false);
  assert.equal(g.call({ action: 'update', number: '001_홍길동', phone: '01012345678', pickup: '2026-12-25' }).error, 'requested');
  assert.equal(ok.order.statusLabel, '취소 요청 · 환불 대기');
  assert.equal(ok.order.refund, '국민은행 ****4567 (홍길동)');
  assert.ok(ok.order.requestedAt, 'request time shown right away');
  assert.equal(JSON.stringify(ok).includes('123456-01'), false, 'full account never returned');
  const row = g.orders()[0];
  assert.deepEqual([row[7], row[13], row[14], row[15]], ['취소요청', '국민은행', '123456-01-234567', '홍길동']);
  assert.ok(row[12] instanceof Date);
  assert.equal(req().error, 'requested');
  assert.equal(g.call({ action: 'info' }).remaining, g.config.CAP - 3, 'requested sets stay counted until the owner cancels');
  const admin = g.call({ action: 'adminOrders', key: g.adminKey }).orders[0];
  assert.equal(admin.refund, '국민은행 123456-01-234567 홍길동');
  const dep = g.call({ action: 'adminDeposits', key: g.adminKey, rows: [{ at: 'x', name: '001_홍길동', amount: 71000 }] });
  assert.equal(dep.results[0].result, '확인 필요: 취소 요청된 주문');
  g.call({ action: 'adminSetStatus', key: g.adminKey, number: '001', status: '취소' });
  assert.equal(g.call({ action: 'lookup', number: '001_홍길동' }).order.statusLabel, '취소됨 · 환불 완료');
  assert.equal(g.call({ action: 'info' }).remaining, g.config.CAP - 1);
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
  assert.equal(Object.keys(sheet.widths).length, 21);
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
  assert.equal(sheet.data[0][18], '수령시각');
  assert.equal(g.call({ action: 'adminSetup' }).error, 'forbidden');
});

test('doPost/doGet wrap JSON', () => {
  const g = fresh();
  const post = g.run(`doPost({ postData: { contents: '{"action":"info"}' } })`);
  assert.equal(JSON.parse(post.content).remaining, g.config.CAP);
  assert.equal(JSON.parse(g.run(`doPost({ postData: { contents: 'nope' } })`).content).error, 'bad_json');
  assert.equal(JSON.parse(g.run(`doGet({ parameter: {} })`).content).ok, true);
});

test('admin parseDeposits reads bank CSV/TSV by header names and drops withdrawals', async () => {
  const { parseDeposits } = await import('./admin.mjs');
  const csv = '토스뱅크 거래내역\n거래 일시,적요,거래 유형,거래 금액,거래 후 잔액\n2026.12.18 20:01:02,001_홍길동,입금,"71,000","171,000"\n2026.12.18 20:05:00,카드대금,출금,"-10,000","161,000"\n';
  assert.deepEqual(parseDeposits(csv), [{ at: '2026.12.18 20:01:02', name: '001_홍길동', amount: 71000, bank: '', account: '' }]);
  const tsv = '날짜\t시간\t입금자명\t입금액\t출금액\n2026-12-18\t20:02\t이몽룡\t35,500\t0\n2026-12-18\t20:03\t\t0\t5,000\n';
  assert.deepEqual(parseDeposits(tsv), [{ at: '2026-12-18 20:02', name: '이몽룡', amount: 35500, bank: '', account: '' }]);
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
  assert.equal(g.call({ action: 'info', test: true }).remaining, g.config.CAP - 2);
  assert.equal(g.call({ action: 'info' }).remaining, g.config.CAP, 'real tabs untouched');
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

test('number lookup hides refund account too; phone-proven views still show it masked', () => {
  const g = fresh();
  order(g);
  g.call({ action: 'adminSetStatus', key: g.adminKey, number: '001', status: '입금완료' });
  g.call({ action: 'requestCancel', number: '001_홍길동', phone: '01012345678', refundBank: '국민은행', refundAccount: '123456-01-234567', refundHolder: '홍길동' });
  assert.equal(g.call({ action: 'lookup', number: '001_홍길동' }).order.refund, '');
  assert.equal(g.call({ action: 'lookup', name: '홍길동', phone: '01012345678' }).order.refund, '국민은행 ****4567 (홍길동)');
});

test('wrong guesses are limited per name and per order; the right answer is refused while locked', () => {
  const g = fresh();
  order(g);
  order(g, { name: '이몽룡', phone: '01022223333' });
  const MAX = g.run('GUARD.MAX_FAILS');
  // 이름+전화번호 대입
  for (let i = 0; i < MAX; i++) assert.equal(g.call({ action: 'lookup', name: '홍길동', phone: '0101234' + String(1000 + i) }).error, 'not_found');
  const locked = g.call({ action: 'lookup', name: '홍길동', phone: '01012345678' });
  assert.equal(locked.error, 'locked');
  assert.match(locked.message, /30분/);
  assert.equal(g.call({ action: 'lookup', number: '001_홍길동' }).error, 'locked', 'number lookup with the same name is locked too');
  assert.equal(g.call({ action: 'lookup', name: '이몽룡', phone: '01022223333' }).ok, true, 'other names unaffected');
  g.cache.clear(); // 창이 끝남
  assert.equal(g.call({ action: 'lookup', name: '홍길동', phone: '01012345678' }).ok, true);
  // 주문번호 + 전화번호 대입(수정·취소·취소 요청)은 주문 순번별로 센다
  for (let i = 0; i < MAX; i++) assert.equal(g.call({ action: 'cancel', number: '002_이몽룡', phone: '0102222' + String(4000 + i) }).error, 'not_found');
  assert.equal(g.call({ action: 'cancel', number: '002_이몽룡', phone: '01022223333' }).error, 'locked');
  assert.equal(g.orders()[1][7], '입금대기', 'locked cancel changed nothing');
  // 테스트 모드 시도는 실제 잠금과 따로 센다
  assert.equal(g.run("guardKey_('seq', 2)"), 'fail:seq:2');
});

test('pickup at the booth: phone must match, only paid orders, never twice', () => {
  const g = fresh();
  order(g, { qty: 2, pickup: '2026-12-26' });
  order(g, { name: '이몽룡', phone: '01022223333' });
  const pick = (over = {}) => g.call({ action: 'adminPickup', key: g.adminKey, number: '001', phone: '010-1234-5678', ...over });
  assert.equal(g.call({ action: 'adminPickup', number: '001', phone: '01012345678' }).error, 'forbidden');
  assert.equal(pick().error, 'not_paid', 'unpaid orders are not handed out');
  g.call({ action: 'adminSetStatus', key: g.adminKey, number: '001', status: '입금완료' });
  assert.equal(pick({ phone: '01012345679' }).error, 'mismatch');
  assert.equal(pick({ number: '001_이몽룡' }).error, 'not_found', 'name in the number must match too');
  clock = Date.parse('2026-12-24T11:00:00+09:00');
  const ok = pick({ note: '현장' });
  assert.equal(ok.ok, true);
  assert.deepEqual([ok.number, ok.qty, ok.status, ok.otherDay], ['001_홍길동', 2, '수령완료', true]);
  const again = pick();
  assert.equal(again.error, 'picked');
  assert.match(again.message, /12월 24일 11:00/);
  const row = g.orders()[0];
  assert.equal(row[7], '수령완료');
  assert.ok(row[18] instanceof Date, '수령시각 filled');
  assert.match(String(row[17]).split('\n').at(-1), /현장 수령 2세트 \(관리 도구\) · 현장/);
  const view = g.call({ action: 'lookup', name: '홍길동', phone: '01012345678' }).order;
  assert.equal(view.statusLabel, '수령완료');
  assert.ok(view.pickedAt);
  assert.equal(view.refundable, false);
  clock = Date.parse('2026-12-22T12:00:00+09:00'); // 취소 기간 안이라도 수령한 주문은 취소 요청을 막는다
  assert.equal(g.call({ action: 'lookup', number: '001_홍길동' }).order.pickupEditable, false);
  assert.equal(g.call({ action: 'update', number: '001_홍길동', phone: '01012345678', pickup: '2026-12-25' }).error, 'picked');
  assert.equal(g.call({ action: 'requestCancel', number: '001_홍길동', phone: '01012345678', refundBank: '국민', refundAccount: '12345678', refundHolder: '홍길동' }).error, 'picked');
  assert.equal(g.call({ action: 'info' }).remaining, g.config.CAP - 3, 'picked sets stay counted');
  const dep = g.call({ action: 'adminDeposits', key: g.adminKey, rows: [{ at: 'x', name: '001_홍길동', amount: 71000 }] });
  assert.equal(dep.results[0].result, '확인 필요: 이미 수령한 주문');
  // 시트에서 손으로 수령완료로 바꿔도 수령시각이 채워진다
  g.call({ action: 'adminSetStatus', key: g.adminKey, number: '002', status: '입금완료' });
  g.ss.getSheetByName('주문').set(3, 8, '수령완료');
  g.run(`onEdit({ range: SpreadsheetApp.getActiveSpreadsheet().getSheetByName('주문').getRange(3, 8), value: '수령완료', oldValue: '입금완료' })`);
  assert.ok(g.orders()[1][18] instanceof Date);
});

test('orders must come through the Worker (PROXY_KEY) with a client IP', () => {
  const g = fresh();
  assert.equal(order(g, { proxyKey: undefined }).error, 'proxy', 'direct call to Apps Script');
  assert.equal(order(g, { proxyKey: 'wrong-key-0123456789abcdefgh' }).error, 'proxy');
  assert.equal(order(g, { clientIp: '' }).error, 'proxy');
  assert.equal(g.orders().length, 0);
  const noKey = loadGas({ now: () => OPEN, proxyKey: null });
  assert.equal(noKey.call({ action: 'order', name: '홍길동', phone: '01012345678', qty: 1, pickup: '2026-12-24', agree: true, proxyKey: null, clientIp: '1.2.3.4' }).error, 'proxy', 'missing property fails closed');
  assert.equal(g.call({ action: 'lookup', number: '001_홍길동' }).error, 'not_found', 'lookups do not need the Worker');
});

test('IP limit: 5 orders per IP (IPv6 /64) per hour; failures do not count; test mode counted apart', () => {
  const g = fresh();
  const ip = '203.0.113.7';
  for (let i = 0; i < 5; i++) assert.equal(order(g, { name: '손님', phone: nextPhone(), clientIp: ip }).ok, true, `order ${i + 1}`);
  const sixth = order(g, { name: '손님', phone: nextPhone(), clientIp: ip });
  assert.equal(sixth.error, 'ip_limit');
  assert.match(sixth.message, /1시간에 5건/);
  assert.equal(order(g, { name: '손님', phone: nextPhone(), clientIp: '203.0.113.8' }).ok, true, 'other IP unaffected');
  clock += 3600_000 + 1;
  assert.equal(order(g, { name: '손님', phone: nextPhone(), clientIp: ip }).ok, true, 'window slides after an hour');

  const g6 = fresh();
  const v6 = (n) => `2001:db8:aa:bb::${n.toString(16)}`;
  for (let i = 0; i < 5; i++) assert.equal(order(g6, { name: '손님', phone: nextPhone(), clientIp: v6(i + 1) }).ok, true);
  assert.equal(order(g6, { name: '손님', phone: nextPhone(), clientIp: '2001:0db8:00aa:00bb:ffff:1:2:3' }).error, 'ip_limit', 'same /64');
  assert.equal(order(g6, { name: '손님', phone: nextPhone(), clientIp: '2001:db8:aa:bc::1' }).ok, true, 'next /64 is separate');
  assert.equal(g6.run("ipKey_('::ffff:198.51.100.4')"), '198.51.100.4');
  assert.equal(g6.run("ipKey_('2001:db8::1')"), '2001:0db8:0000:0000::/64');

  const gf = fresh();
  order(gf, { clientIp: ip });
  for (let i = 0; i < 6; i++) assert.equal(order(gf, { name: '다른', clientIp: ip }).error, 'duplicate');
  assert.equal(order(gf, { name: '손님', phone: nextPhone(), clientIp: ip }).ok, true, 'rejected orders are not counted');

  clock = Date.parse('2026-12-15T12:00:00+09:00');
  const gt = loadGas({ now: () => clock });
  for (let i = 0; i < 5; i++) order(gt, { test: true, name: '손님', phone: nextPhone(), clientIp: ip });
  assert.equal(order(gt, { test: true, name: '손님', phone: nextPhone(), clientIp: ip }).error, 'ip_limit');
  clock = OPEN;
  assert.equal(order(gt, { name: '손님', phone: nextPhone(), clientIp: ip }).ok, true, 'test-mode orders do not use up the real limit');
});

test('Worker: orders get its IP and key, busy/overload retried, info cached path, others refused', async () => {
  const { default: worker } = await import('../worker/index.js');
  const env = { GAS_URL: 'https://gas.example/exec', PROXY_KEY: 'worker-secret-0123456789abcdef', RETRY_MS: '1', RETRY_FOR_MS: '200' };
  const realFetch = globalThis.fetch;
  const sent = [];
  let replies = [];
  globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return new Response(replies.length ? replies.shift() : '{"ok":true}'); };
  const post = (body, headers = {}) => worker.fetch(new Request('https://w.example/', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'CF-Connecting-IP': '198.51.100.9', ...headers } }), env);
  try {
    const ok = await post({ action: 'order', name: '홍길동', proxyKey: 'forged', clientIp: '1.1.1.1', loadIp: '9.9.9.9' });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('Access-Control-Allow-Origin'), '*');
    assert.deepEqual(sent.at(-1), { action: 'order', name: '홍길동', proxyKey: env.PROXY_KEY, clientIp: '198.51.100.9' }, 'forged key/IP and loadIp ignored');

    // 부하 테스트 IP는 테스트 모드 + 비밀 키 헤더일 때만
    await post({ action: 'order', loadIp: '198.18.0.7' }, { 'X-Proxy-Key': env.PROXY_KEY });
    assert.equal(sent.at(-1).clientIp, '198.51.100.9', 'not in test mode');
    await post({ action: 'order', test: true, loadIp: '198.18.0.7' }, { 'X-Proxy-Key': 'wrong' });
    assert.equal(sent.at(-1).clientIp, '198.51.100.9', 'wrong key');
    await post({ action: 'order', test: true, loadIp: '198.18.0.7' }, { 'X-Proxy-Key': env.PROXY_KEY });
    assert.equal(sent.at(-1).clientIp, '198.18.0.7');
    assert.equal('loadIp' in sent.at(-1), false);

    // busy·구글 과부하 화면은 다시 보낸다
    sent.length = 0;
    replies = ['{"ok":false,"error":"busy","message":"몰림"}', '<html>너무 많은 스크립트</html>', '{"ok":true,"order":{"number":"001_홍길동"}}'];
    assert.equal((await (await post({ action: 'order' })).json()).order.number, '001_홍길동');
    assert.equal(sent.length, 3);
    // 과부하 화면 뒤 duplicate면 앞 시도가 접수됐을 수 있다고 안내
    replies = ['<html>오류</html>', '{"ok":false,"error":"duplicate","message":"이미 있음"}'];
    assert.equal((await (await post({ action: 'order' })).json()).error, 'maybe_placed');
    // 그냥 duplicate·마감 같은 답은 그대로
    replies = ['{"ok":false,"error":"duplicate","message":"이미 있음"}'];
    assert.equal((await (await post({ action: 'order' })).json()).error, 'duplicate');
    // 계속 busy면 시간 안에서만 다시 보내고 busy를 돌려준다
    replies = Array(500).fill('{"ok":false,"error":"busy","message":"몰림"}');
    assert.equal((await (await post({ action: 'order' })).json()).error, 'busy');
    replies = [];

    // 남은 수량 확인은 Worker를 거치고(캐시는 Cloudflare에서만), 그 밖의 동작은 받지 않는다
    sent.length = 0;
    assert.equal((await (await post({ action: 'info', test: true, extra: 1 })).json()).ok, true);
    assert.deepEqual(sent.at(-1), { action: 'info', test: true }, 'only the action and test flag are forwarded');
    assert.equal((await post({ action: 'lookup', number: '001' })).status, 400);
    assert.equal((await post('x'.repeat(5000))).status, 413);
    assert.equal((await post('not json')).status, 400);
    assert.equal((await worker.fetch(new Request('https://w.example/'), env)).status, 405);
    assert.equal((await worker.fetch(new Request('https://w.example/', { method: 'OPTIONS' }), env)).status, 204);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('deposit bank/account: parsed from bank exports and stacked on the matched order', async () => {
  const { parseDeposits } = await import('./admin.mjs');
  const toss = '거래 일시,적요,거래 유형,거래 기관,계좌번호,거래 금액,거래 후 잔액\n2026.12.18 21:03:00,001_홍길동,입금,국민은행,123456-01-234567,"35,500","35,500"\n';
  assert.deepEqual(parseDeposits(toss), [{ at: '2026.12.18 21:03:00', name: '001_홍길동', amount: 35500, bank: '국민은행', account: '123456-01-234567' }]);

  const g = fresh();
  order(g);                                                 // 001_홍길동 35,500
  order(g, { name: '이몽룡', phone: '01022223333', qty: 2 }); // 002_이몽룡 71,000
  g.call({ action: 'adminDeposits', key: g.adminKey, rows: [
    { at: '12/18 21:03', name: '001_홍길동', amount: 35500, bank: '국민은행', account: '123456-01-234567' },
    { at: '12/18 21:05', name: '002이몽룡', amount: 35500, bank: '신한은행', account: '110-123-456789' } // 금액 다름
  ] });
  const o = () => g.orders();
  assert.deepEqual([o()[0][19], o()[0][20]], ['국민은행', '123456-01-234567']);
  assert.deepEqual([o()[1][19], o()[1][20]], ['', ''], 'unmatched deposits do not touch the order');
  assert.deepEqual(g.deposits()[1].slice(7, 9), ['신한은행', '110-123-456789'], 'kept on the deposit row');
  g.ss.getSheetByName('입금내역').set(3, 4, '002');   // 수동 확정
  g.call({ action: 'adminDeposits', key: g.adminKey, rows: [] });
  assert.deepEqual([o()[1][19], o()[1][20]], ['신한은행', '110-123-456789']);
  g.call({ action: 'adminSetStatus', key: g.adminKey, number: '002', status: '입금대기' });
  g.call({ action: 'adminDeposits', key: g.adminKey, rows: [{ at: '12/19 10:00', name: '002_이몽룡', amount: 71000, bank: '카카오뱅크', account: '3333-01-1234567' }] });
  assert.deepEqual([o()[1][19], o()[1][20]], ['신한은행\n카카오뱅크', '110-123-456789\n3333-01-1234567'], 'stacked one per line');
  const admin = g.call({ action: 'adminOrders', key: g.adminKey }).orders[1];
  assert.equal(admin.depositAccount, '110-123-456789\n3333-01-1234567');
  assert.equal(JSON.stringify(g.call({ action: 'lookup', name: '이몽룡', phone: '01022223333' })).includes('110-123'), false, 'never shown to customers');
});

test('admin reads .xlsx deposit exports (shared strings, inline strings, date serials) without extra packages', async () => {
  const { parseDeposits, readDepositFile } = await import('./admin.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'po-xlsx-'));
  try {
    mkdirSync(join(dir, 'x/xl/_rels'), { recursive: true });
    mkdirSync(join(dir, 'x/xl/worksheets'), { recursive: true });
    writeFileSync(join(dir, 'x/xl/workbook.xml'), '<workbook xmlns:r="r"><sheets><sheet name="내역" sheetId="1" r:id="rId1"/></sheets></workbook>');
    writeFileSync(join(dir, 'x/xl/_rels/workbook.xml.rels'), '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
    const words = ['거래 일시', '적요', '거래 유형', '거래 기관', '계좌번호', '거래 금액', '001_홍길동', '입금', '국민은행', '출금'];
    writeFileSync(join(dir, 'x/xl/sharedStrings.xml'), '<sst>' + words.map((w) => `<si><t>${w}</t></si>`).join('') + '</sst>');
    const s = (ref, i) => `<c r="${ref}" t="s"><v>${i}</v></c>`;
    writeFileSync(join(dir, 'x/xl/worksheets/sheet1.xml'), '<worksheet><sheetData>'
      + '<row r="1"><c r="A1" t="inlineStr"><is><t>토스뱅크 거래내역 &amp; 잔액</t></is></c></row>'
      + `<row r="3">${s('A3', 0)}${s('B3', 1)}${s('C3', 2)}${s('D3', 3)}${s('E3', 4)}${s('F3', 5)}</row>`
      + `<row r="4"><c r="A4"><v>46374.875</v></c>${s('B4', 6)}${s('C4', 7)}${s('D4', 8)}<c r="E4" t="inlineStr"><is><t>123456-01-234567</t></is></c><c r="F4"><v>35500</v></c></row>`
      + `<row r="5"><c r="A5"><v>46374.9</v></c><c r="B5" t="inlineStr"><is><t>카드</t></is></c>${s('C5', 9)}<c r="F5"><v>-1000</v></c></row>`
      + '</sheetData></worksheet>');
    execFileSync('zip', ['-q', '-r', join(dir, 'export.xlsx'), 'xl'], { cwd: join(dir, 'x') });
    assert.deepEqual(parseDeposits(readDepositFile(join(dir, 'export.xlsx'))), [{ at: '2026-12-18 21:00:00', name: '001_홍길동', amount: 35500, bank: '국민은행', account: '123456-01-234567' }]);
    writeFileSync(join(dir, 'bad.xlsx'), 'not a zip');
    assert.throws(() => readDepositFile(join(dir, 'bad.xlsx')), /암호/);
    assert.throws(() => readDepositFile(join(dir, 'old.xls')), /\.xlsx/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('orders: inputs checked before the lock, short lock wait, writes flushed before the lock is released', () => {
  const g = fresh();
  let waited = [];
  g.run('LockService').getScriptLock = () => ({ waitLock(ms) { waited.push(ms); }, releaseLock() {} });
  assert.equal(order(g, { qty: 9 }).error, 'qty');
  assert.deepEqual(waited, [], 'bad input never waits for the lock');
  g.run('this.__flushes = 0');
  const before = 0;
  assert.equal(order(g).ok, true);
  assert.deepEqual(waited, [g.run('ORDER_LOCK_WAIT_MS')]);
  assert.ok(g.run('ORDER_LOCK_WAIT_MS') <= 10000);
  assert.equal(g.run('__flushes') - before, 1, 'flushed before release');
  g.run('LockService').getScriptLock = () => ({ waitLock() { throw new Error('timeout'); }, releaseLock() {} });
  assert.equal(order(g, { phone: nextPhone() }).error, 'busy');
  assert.equal(g.orders().length, 1, 'busy means nothing was written (safe for the Worker to retry)');
});
