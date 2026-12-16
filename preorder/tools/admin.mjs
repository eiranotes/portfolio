// 선주문 관리 도구 (운영 Apps Script 웹 앱에 ADMIN_KEY로 요청)
//
//   node preorder/tools/admin.mjs orders                      주문 목록·요약
//   node preorder/tools/admin.mjs deposits <입금내역.csv|tsv> [--dry-run]
//                                                             입금내역을 올리고 주문과 맞춘다
//   node preorder/tools/admin.mjs status <001> <입금완료|입금대기|수령완료|취소요청|취소> [메모]
//   node preorder/tools/admin.mjs pickup <001> <손님이 말한 전화번호> [메모]
//                                                             현장 수령: 번호·전화번호가 맞고 입금완료일 때만 수령완료로 바꾼다
//   node preorder/tools/admin.mjs setup                       시트 머리글·열 너비·줄바꿈 다시 맞추기(데이터는 그대로)
//   (어느 명령이든 --test 를 붙이면 12/17 21시 전까지 테스트 탭에 대해 실행)
//
// 주소와 키: 환경변수 PREORDER_API·PREORDER_ADMIN_KEY 또는 preorder/.admin.local.json
// ({"api":"https://script.google.com/macros/s/…/exec","key":"…"}, git 제외).
import { readFileSync, existsSync } from 'node:fs';

const localFile = new URL('../.admin.local.json', import.meta.url);
const local = existsSync(localFile) ? JSON.parse(readFileSync(localFile, 'utf8')) : {};
const API = process.env.PREORDER_API || local.api;
const KEY = process.env.PREORDER_ADMIN_KEY || local.key;

async function call(body) {
  if (!API || !KEY) throw new Error('PREORDER_API·PREORDER_ADMIN_KEY 또는 preorder/.admin.local.json 이 필요해요.');
  const test = process.argv.includes('--test') ? { test: true } : {};
  const res = await fetch(API, { method: 'POST', body: JSON.stringify({ ...body, ...test, key: KEY }), redirect: 'follow' });
  const json = await res.json();
  if (!json.ok) throw new Error(`${json.error}: ${json.message}`);
  return json;
}

/** CSV/TSV 입금내역을 {at, name, amount}로 읽는다. 머리글 이름으로 열을 찾고 출금·0원은 뺀다. */
export function parseDeposits(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  const delim = lines[0].includes('\t') ? '\t' : ',';
  const split = (line) => {
    if (delim === '\t') return line.split('\t').map((s) => s.trim());
    const out = []; let cur = ''; let q = false;
    for (const ch of line) {
      if (ch === '"') q = !q;
      else if (ch === ',' && !q) { out.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  const headerIdx = lines.findIndex((l) => /금액|입금/.test(l) && /일시|날짜|일자|시간/.test(l));
  if (headerIdx < 0) throw new Error('머리글(거래일시·입금자명·금액)을 찾지 못했어요.');
  const head = split(lines[headerIdx]);
  const find = (...patterns) => { for (const p of patterns) { const i = head.findIndex((h) => p.test(h)); if (i >= 0) return i; } return -1; };
  const col = {
    at: find(/거래\s*일시/, /일시/, /날짜|일자/),
    name: find(/입금자|보낸\s*분|보낸\s*사람/, /적요/, /내용|거래처|받는/, /메모/),
    amount: find(/입금\s*(금)?액/, /^입금$/, /거래\s*금액/, /^금액$/),
    type: find(/거래\s*유형|구분|종류/),
    time: find(/^시간$|거래\s*시간/)
  };
  if (col.name < 0 || col.amount < 0) throw new Error('입금자명·금액 열을 찾지 못했어요: ' + head.join(' | '));
  return lines.slice(headerIdx + 1).map(split).map((c) => ({
    at: [c[col.at], col.time >= 0 ? c[col.time] : ''].filter(Boolean).join(' '),
    name: c[col.name] || '',
    amount: Number(String(c[col.amount] || '').replace(/[^\d.-]/g, '')),
    type: col.type >= 0 ? c[col.type] : ''
  })).filter((r) => r.amount > 0 && !/출금|이체\s*출/.test(r.type)).map(({ type, ...r }) => r);
}

const won = (n) => Number(n).toLocaleString('ko-KR') + '원';

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'orders') {
    const r = await call({ action: 'adminOrders' });
    const by = (s) => r.orders.filter((o) => o.status === s);
    const sets = (list) => list.reduce((n, o) => n + o.qty, 0);
    console.log(`남은 수량 ${r.remaining}세트 · 입금대기 ${by('입금대기').length}건(${sets(by('입금대기'))}세트) · 입금완료 ${by('입금완료').length}건(${sets(by('입금완료'))}세트) · 수령완료 ${by('수령완료').length}건(${sets(by('수령완료'))}세트) · 취소요청 ${by('취소요청').length}건 · 취소 ${by('취소').length}건`);
    for (const o of r.orders) console.log([o.number, o.qty + '세트', o.pickup, won(o.amount), o.status, o.createdAt, o.paidNote].join('\t'));
  } else if (cmd === 'deposits') {
    const file = rest.find((a) => !a.startsWith('--'));
    if (!file) throw new Error('입금내역 파일 경로를 주세요.');
    const rows = parseDeposits(readFileSync(file, 'utf8'));
    console.log(`입금 ${rows.length}건을 읽었어요.`);
    if (rest.includes('--dry-run')) { rows.forEach((r) => console.log([r.at, r.name, won(r.amount)].join('\t'))); return; }
    const r = await call({ action: 'adminDeposits', rows });
    console.log(`새로 올린 입금 ${r.added}건 · 입금완료로 바꾼 주문 ${r.applied}건 · 확인 필요 ${r.review}건`);
    for (const x of r.results) console.log([x.at, x.name, won(x.amount), x.number || '-', x.result].join('\t'));
  } else if (cmd === 'status') {
    const [number, status, ...note] = rest.filter((a) => !a.startsWith('--'));
    const r = await call({ action: 'adminSetStatus', number, status, note: note.join(' ') });
    console.log(`${r.number} → ${r.status}`);
  } else if (cmd === 'pickup') {
    const [number, phone, ...note] = rest.filter((a) => !a.startsWith('--'));
    if (!number || !phone) throw new Error('사용법: pickup <주문 순번 또는 주문번호> <전화번호> [메모]');
    const r = await call({ action: 'adminPickup', number, phone, note: note.join(' ') });
    console.log(`내주세요: ${r.number} · ${r.qty}세트 → 수령완료`);
    if (r.otherDay) console.log(`참고: 주문한 수령일은 ${r.pickup}입니다.`);
  } else if (cmd === 'setup') {
    const r = await call({ action: 'adminSetup' });
    console.log(`서식 적용: ${r.sheets.join(', ')}`);
  } else {
    console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(0, 13).join('\n'));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e.message); process.exit(1); });
