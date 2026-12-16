// 선주문 관리 도구 (운영 Apps Script 웹 앱에 ADMIN_KEY로 요청)
//
//   node preorder/tools/admin.mjs orders                      주문 목록·요약
//   node preorder/tools/admin.mjs deposits <입금내역.xlsx|csv|tsv> [--dry-run]
//                                                             입금내역을 올리고 주문과 맞춘다(보낸 은행·계좌도 주문에 쌓임)
//   node preorder/tools/admin.mjs status <001> <입금완료|입금대기|수령완료|취소요청|취소> [메모]
//   node preorder/tools/admin.mjs pickup <001> <손님이 말한 전화번호> [메모]
//                                                             현장 수령: 번호·전화번호가 맞고 입금완료일 때만 수령완료로 바꾼다
//   node preorder/tools/admin.mjs setup                       시트 머리글·열 너비·줄바꿈 다시 맞추기(데이터는 그대로)
//   (어느 명령이든 --test 를 붙이면 12/17 21시 전까지 테스트 탭에 대해 실행)
//
// 주소와 키: 환경변수 PREORDER_API·PREORDER_ADMIN_KEY 또는 preorder/.admin.local.json
// ({"api":"https://script.google.com/macros/s/…/exec","key":"…"}, git 제외).
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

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

/** CSV/TSV 입금내역을 {at, name, amount, bank, account}로 읽는다. 머리글 이름으로 열을 찾고 출금·0원은 뺀다.
 *  bank·account는 입금한 사람(보낸 쪽)의 은행·계좌(예: 토스뱅크 내보내기의 '거래 기관'·'계좌번호'). 없으면 빈 값. */
export function parseDeposits(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  // 맨 위 제목 줄(예: '토스뱅크 거래내역')에는 구분자가 없을 수 있어 전체에서 판단한다.
  const delim = lines.some((l) => l.includes('\t')) ? '\t' : ',';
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
    time: find(/^시간$|거래\s*시간/),
    bank: find(/거래\s*기관|상대\s*(은행|기관)|보낸\s*(분\s*)?(은행|기관)|입금\s*은행|^은행(명)?$/),
    account: find(/상대\s*계좌|보낸\s*(분\s*)?계좌|입금\s*계좌|^계좌\s*번호$/)
  };
  if (col.name < 0 || col.amount < 0) throw new Error('입금자명·금액 열을 찾지 못했어요: ' + head.join(' | '));
  const cell = (c, i) => (i >= 0 ? c[i] || '' : '');
  return lines.slice(headerIdx + 1).map(split).map((c) => ({
    at: [excelDate(cell(c, col.at)), cell(c, col.time)].filter(Boolean).join(' '),
    name: c[col.name] || '',
    amount: Number(String(c[col.amount] || '').replace(/[^\d.-]/g, '')),
    type: cell(c, col.type),
    bank: cell(c, col.bank),
    account: cell(c, col.account)
  })).filter((r) => r.amount > 0 && !/출금|이체\s*출/.test(r.type)).map(({ type, ...r }) => r);
}

/** 엑셀 날짜 일련번호(46009.875 등)를 '2026-12-18 21:00:00'으로. 글자로 된 날짜는 그대로. */
function excelDate(v) {
  if (!/^\d{5}(\.\d+)?$/.test(String(v))) return v;
  const d = new Date(Math.round((Number(v) - 25569) * 86400000));
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

/** 입금내역 파일을 글로 읽는다. .xlsx는 첫 시트를 TSV로 바꾸고, CSV가 UTF-8이 아니면 EUC-KR로 읽는다. */
export function readDepositFile(file) {
  if (/\.xls$/i.test(file)) throw new Error('옛 엑셀(.xls)은 못 읽어요. 엑셀에서 .xlsx나 CSV로 저장해 주세요.');
  if (/\.xlsx$/i.test(file)) return xlsxToTsv(file);
  const buf = readFileSync(file);
  const utf8 = buf.toString('utf8');
  return utf8.includes('\uFFFD') ? new TextDecoder('euc-kr').decode(buf) : utf8;
}

function xlsxToTsv(file) {
  const unz = (part) => { try { return execFileSync('unzip', ['-p', file, part], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; } };
  const wb = unz('xl/workbook.xml');
  if (!wb) throw new Error('엑셀을 열지 못했어요. 암호가 걸린 파일이면 엑셀에서 열어 암호 없이 저장하거나 CSV로 저장해 주세요.');
  const dec = (t) => t.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');
  const rid = (wb.match(/<sheet\b[^>]*\br:id="([^"]+)"/) || [])[1];
  const rel = rid && (unz('xl/_rels/workbook.xml.rels').match(new RegExp('<Relationship\\b[^>]*Id="' + rid + '"[^>]*>')) || [])[0];
  const target = (rel && (rel.match(/Target="([^"]+)"/) || [])[1]) || 'worksheets/sheet1.xml';
  const sheet = unz(target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, ''));
  const shared = [...unz('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => [...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => dec(t[1])).join(''));
  const colIndex = (ref) => [...ref.replace(/\d+/g, '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  return [...sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].map((row) => {
    const out = [];
    for (const c of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1], inner = c[2] || '';
      const ref = (attrs.match(/\br="([A-Z]+\d+)"/) || [])[1];
      const type = (attrs.match(/\bt="([^"]+)"/) || [])[1];
      const v = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      let text = type === 's' ? shared[Number(v)] : type === 'inlineStr' ? [...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => dec(t[1])).join('') : dec(v || '');
      out[ref ? colIndex(ref) : out.length] = String(text ?? '').replace(/[\t\r\n]+/g, ' ').trim();
    }
    return Array.from(out, (x) => x ?? '').join('\t');
  }).join('\n');
}

const won = (n) => Number(n).toLocaleString('ko-KR') + '원';

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'orders') {
    const r = await call({ action: 'adminOrders' });
    const by = (s) => r.orders.filter((o) => o.status === s);
    const sets = (list) => list.reduce((n, o) => n + o.qty, 0);
    console.log(`남은 수량 ${r.remaining}세트 · 입금대기 ${by('입금대기').length}건(${sets(by('입금대기'))}세트) · 입금완료 ${by('입금완료').length}건(${sets(by('입금완료'))}세트) · 수령완료 ${by('수령완료').length}건(${sets(by('수령완료'))}세트) · 취소요청 ${by('취소요청').length}건 · 취소 ${by('취소').length}건`);
    const flat = (s) => String(s || '').replace(/\n/g, ' / ');
    for (const o of r.orders) console.log([o.number, o.qty + '세트', o.pickup, won(o.amount), o.status, o.createdAt, o.paidNote, flat(o.depositBank), flat(o.depositAccount)].join('\t'));
    // 환불 계좌가 입금한 계좌와 다르면 보내기 전에 오픈카톡으로 확인한다(남이 취소 요청에 자기 계좌를 넣었을 수 있음).
    const digits = (s) => String(s || '').replace(/\D/g, '');
    const requested = r.orders.filter((o) => o.status === '취소요청');
    if (requested.length) console.log('\n환불 확인 (환불 계좌 ↔ 입금한 계좌)');
    for (const o of requested) {
      const dep = String(o.depositAccount || '').split('\n').filter((a) => a && a !== '-');
      const known = dep.filter((a) => !a.includes('*'));
      const same = known.some((a) => digits(a) === digits(o.refundAccount));
      const mark = !dep.length ? '? 입금 계좌 기록 없음' : !known.length ? '? 입금 계좌가 가려져 있음, 끝자리로 확인' : same ? '같음' : '⚠ 다름 — 보내기 전에 확인';
      console.log([o.number, '환불 ' + o.refund, '입금 ' + flat(o.depositBank) + ' ' + flat(o.depositAccount), mark].join('\t'));
    }
  } else if (cmd === 'deposits') {
    const file = rest.find((a) => !a.startsWith('--'));
    if (!file) throw new Error('입금내역 파일 경로를 주세요.');
    const rows = parseDeposits(readDepositFile(file));
    console.log(`입금 ${rows.length}건을 읽었어요.`);
    if (rest.includes('--dry-run')) { rows.forEach((r) => console.log([r.at, r.name, won(r.amount), r.bank, r.account].join('\t'))); return; }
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
