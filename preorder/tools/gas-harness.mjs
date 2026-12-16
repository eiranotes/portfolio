// Code.gs를 Node에서 돌리기 위한 가짜 Apps Script 환경(시트는 메모리). 테스트·모의 서버 전용.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const CODE = new URL('../apps-script/Code.gs', import.meta.url);

class FakeRange {
  constructor(sheet, row, col, nr = 1, nc = 1) { Object.assign(this, { sheet, row, col, nr, nc }); }
  getValues() {
    const out = [];
    for (let r = 0; r < this.nr; r++) {
      const line = [];
      for (let c = 0; c < this.nc; c++) line.push(this.sheet.cell(this.row + r, this.col + c));
      out.push(line);
    }
    return out;
  }
  getValue() { return this.sheet.cell(this.row, this.col); }
  setValues(values) {
    values.forEach((line, r) => line.forEach((v, c) => this.sheet.set(this.row + r, this.col + c, v)));
    return this;
  }
  setValue(v) { this.sheet.set(this.row, this.col, v); return this; }
  setNumberFormat() { return this; }
  setDataValidation() { return this; }
  setFontWeight() { return this; }
  setVerticalAlignment() { return this; }
  setWrapStrategy() { return this; }
  getSheet() { return this.sheet; }
  getRow() { return this.row; }
  getColumn() { return this.col; }
  getNumRows() { return this.nr; }
  getNumColumns() { return this.nc; }
}

class FakeSheet {
  constructor(name) { this.name = name; this.data = []; }
  getName() { return this.name; }
  getLastRow() { return this.data.length; }
  cell(r, c) { const v = (this.data[r - 1] || [])[c - 1]; return v === undefined ? '' : v; }
  set(r, c, v) {
    while (this.data.length < r) this.data.push([]);
    this.data[r - 1][c - 1] = v;
  }
  appendRow(row) { this.data.push(row.map((v) => (v === undefined ? '' : v))); }
  getDataRange() {
    const nc = Math.max(1, ...this.data.map((r) => r.length));
    return new FakeRange(this, 1, 1, Math.max(1, this.data.length), nc);
  }
  getRange(row, col, nr, nc) { return new FakeRange(this, row, col, nr, nc); }
  setFrozenRows() {}
  setColumnWidth(c, w) { (this.widths ||= {})[c] = w; }
  getMaxRows() { return Math.max(1000, this.data.length); }
}

class FakeSpreadsheet {
  constructor() { this.sheets = new Map(); }
  getSheetByName(n) { return this.sheets.get(n) || null; }
  insertSheet(n) { const s = new FakeSheet(n); this.sheets.set(n, s); return s; }
  deleteSheet(sheet) { this.sheets.delete(sheet.getName()); }
  setSpreadsheetTimeZone() {}
}

const chain = () => new Proxy({}, { get: (_, k) => (k === 'build' ? () => ({}) : () => chain()) });

export function loadGas({ now = () => Date.now(), adminKey = 'test-admin-key-0123456789abcdef', proxyKey = 'test-proxy-key-0123456789abcdef' } = {}) {
  const ss = new FakeSpreadsheet();
  const cache = new Map();
  const fmt = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const sandbox = {
    console,
    __now: now,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      flush() { sandbox.__flushes = (sandbox.__flushes || 0) + 1; },
      newDataValidation: chain,
      WrapStrategy: { WRAP: 'WRAP', CLIP: 'CLIP', OVERFLOW: 'OVERFLOW' },
      getUi: () => ({ createMenu: chain, alert: () => {}, ButtonSet: { OK: 0 } })
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    // 만료 시간은 흉내 내지 않는다(테스트에서 cache.clear()로 창이 끝난 것처럼 만든다).
    CacheService: { getScriptCache: () => ({ get: (k) => (cache.has(k) ? cache.get(k) : null), put: (k, v) => { cache.set(k, String(v)); }, remove: (k) => { cache.delete(k); } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => ({ ADMIN_KEY: adminKey, PROXY_KEY: proxyKey }[k] ?? null) }) },
    Utilities: {
      formatDate(d, tz, pattern) {
        const p = Object.fromEntries(fmt.formatToParts(new Date(d.getTime())).map((x) => [x.type, x.value]));
        if (pattern === 'M/d HH:mm') return `${p.month}/${p.day} ${p.hour}:${p.minute}`;
        return `${p.month}월 ${p.day}일 ${p.hour}:${p.minute}`;
      }
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ content: s, setMimeType() { return this; } }) }
  };
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(CODE, 'utf8') + '\nnow_ = function () { return new Date(__now()); };', sandbox, { filename: 'Code.gs' });
  vm.runInContext('setup();', sandbox);
  const call = (body) => JSON.parse(JSON.stringify(vm.runInContext('handle_', sandbox)(body)));
  return {
    call,
    ss,
    run: (expr) => vm.runInContext(expr, sandbox),
    config: JSON.parse(vm.runInContext('JSON.stringify(CONFIG)', sandbox)),
    orders: () => structuredClone(ss.getSheetByName('주문').data.slice(1)),
    deposits: () => structuredClone(ss.getSheetByName('입금내역').data.slice(1)),
    cache,
    proxyKey,
    adminKey
  };
}
