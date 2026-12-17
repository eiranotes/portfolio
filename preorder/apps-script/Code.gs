/**
 * 아델리드로우 서일페 V.22 선주문 — Google Apps Script 백엔드
 *
 * 독립 실행형 프로젝트로 두고 스크립트 속성 SHEET_ID의 시트를 쓴다(시트에 붙인 프로젝트면 그 시트).
 * 웹 앱으로 배포한다. 시트는 소유자만 볼 수 있다. 주문 페이지(info.adeliedraw.com/preorder/)는
 * 이 웹 앱에 JSON을 POST한다. 설치 방법은 ../README.md.
 *
 * 시트
 *   주문      한 행 = 주문 1건. 상태: 입금대기 · 입금완료 · 수령완료(현장에서 내줌) · 취소요청(입금 후 환불 요청) · 취소
 *             맨 끝 '변경기록' 칸에 접수·수정·입금·취소를 한 줄씩 쌓는다(참고용, 행은 늘지 않는다).
 *   입금내역  입금 거래를 붙여 넣으면 바로 주문과 맞춘다(시트에 붙인 프로젝트면 '아델리 선주문' 메뉴도 생긴다).
 */

var CONFIG = {
  PRODUCT: '스테인드글라스 키스컷 V3 세트',
  PRICE: 35500,
  CAP: 600,
  MAX_PER_PERSON: 3,
  // 주문은 12월 17일(목) 21시부터 12월 20일(일) 21시까지.
  OPENS_AT: '2026-12-17T21:00:00+09:00',
  CLOSES_AT: '2026-12-20T21:00:00+09:00',
  // 수령일 변경과 취소·취소 요청은 모두 12월 22일(화) 24시까지. 그 뒤는 오픈카톡으로.
  CANCEL_UNTIL: '2026-12-23T00:00:00+09:00',
  PICKUP_DATES: [
    { value: '2026-12-24', label: '12월 24일 (목)' },
    { value: '2026-12-25', label: '12월 25일 (금)' },
    { value: '2026-12-26', label: '12월 26일 (토)' },
    { value: '2026-12-27', label: '12월 27일 (일)' }
  ],
  BANK: { name: '토스뱅크', holder: '이유미', account: '1000-1578-2888' },
  BOOTH: '코엑스 C홀 F-34',
  CONTACT: { kakao: 'https://open.kakao.com/o/sC38OMbd' },
  TZ: 'Asia/Seoul'
};

var SHEET_ORDERS = '주문';
var SHEET_DEPOSITS = '입금내역';
// 주문 시작 전 소유자 확인용 테스트 모드(page ?test=1 → body.test). 테스트 탭에만 쓰고 기간 제한을 풀며, 주문이 열리는 12/17 21시부터 막힌다.
var TEST_SHEETS = { orders: '테스트_주문', deposits: '테스트_입금내역' };
var TEST_MODE = false;
var ORDER_HEADERS = ['주문번호', '순번', '이름', '전화번호', '개수', '수령일', '입금액', '상태', '접수시각', '수정시각', '입금확인시각', '입금내역', '취소요청시각', '환불은행', '환불계좌', '환불예금주', '메모', '변경기록', '수령시각', '입금은행', '입금계좌'];
var DEPOSIT_HEADERS = ['거래일시', '입금자명', '입금액', '수동 주문번호', '매칭 주문번호', '결과', '처리시각', '은행', '계좌번호'];
var O = { number: 0, seq: 1, name: 2, phone: 3, qty: 4, pickup: 5, amount: 6, status: 7, createdAt: 8, updatedAt: 9, paidAt: 10, paidNote: 11, requestedAt: 12, refundBank: 13, refundAccount: 14, refundHolder: 15, memo: 16, changeLog: 17, pickedAt: 18, depositBank: 19, depositAccount: 20 };
// 은행·계좌번호: 입금한 사람(보낸 쪽)의 은행과 계좌. 매칭되면 주문의 입금은행·입금계좌에 쌓아 환불·현장 확인에 쓴다.
var D = { at: 0, name: 1, amount: 2, manual: 3, matched: 4, result: 5, processedAt: 6, bank: 7, account: 8 };
var STATUS = { WAITING: '입금대기', PAID: '입금완료', PICKED: '수령완료', REQUESTED: '취소요청', CANCELLED: '취소' };
var STATUS_LABEL = { '입금대기': '접수완료 · 입금대기', '입금완료': '입금완료', '수령완료': '수령완료', '취소요청': '취소 요청 · 환불 대기', '취소': '취소됨' };
var ALL_STATUS = [STATUS.WAITING, STATUS.PAID, STATUS.PICKED, STATUS.REQUESTED, STATUS.CANCELLED];
// 조회·수정·취소에서 틀린 시도를 이름별·주문(순번)별로 센다. 창 안에서 MAX_FAILS번 틀리면 맞는 값도 창이 끝날 때까지 거절한다.
var GUARD = { MAX_FAILS: 8, WINDOW_S: 1800 };
// 주문은 Cloudflare Worker(preorder/worker)를 거쳐야 한다. Worker가 스크립트 속성 PROXY_KEY와 요청 IP(clientIp)를 붙인다.
// 같은 IP(IPv6는 /64)에서 최근 WINDOW_S초 안에 접수된 주문이 MAX_ORDERS건이면 더 받지 않는다.
var IP_LIMIT = { MAX_ORDERS: 5, WINDOW_S: 3600 };
// 주문 잠금 대기(ms). 길게 기다리면 대기 중인 실행이 계정당 동시 실행 30개를 다 차지한다(부하 테스트 2026-12-16).
var ORDER_LOCK_WAIT_MS = 8000;

// ---------- 웹 앱 입구 ----------

function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) || 'info';
  if (action !== 'info') return json_({ ok: false, error: 'method', message: '잘못된 요청입니다.' });
  return json_(handle_({ action: 'info' }));
}

function doPost(e) {
  var body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'bad_json', message: '잘못된 요청입니다.' });
  }
  return json_(handle_(body));
}

function handle_(body) {
  if (body && body.test === true) {
    if (now_().getTime() >= Date.parse(CONFIG.OPENS_AT)) return fail_('test_closed', '테스트 모드는 12월 17일(목) 21시까지만 쓸 수 있습니다. 주소에서 ?test=1 을 빼고 이용해 주세요.');
    return withTestSheets_(function () { return handleReal_(body); });
  }
  return handleReal_(body);
}

function withTestSheets_(fn) {
  var keep = [SHEET_ORDERS, SHEET_DEPOSITS, TEST_MODE];
  SHEET_ORDERS = TEST_SHEETS.orders;
  SHEET_DEPOSITS = TEST_SHEETS.deposits;
  TEST_MODE = true;
  try {
    if (!ss_().getSheetByName(SHEET_ORDERS)) prepareSheets_();
    return fn();
  } finally {
    SHEET_ORDERS = keep[0];
    SHEET_DEPOSITS = keep[1];
    TEST_MODE = keep[2];
  }
}

function handleReal_(body) {
  try {
    switch (body.action) {
      case 'info': return info_();
      case 'order': return placeOrder_(body); // 입력 확인은 잠금 밖, 읽기·쓰기만 잠금 안
      case 'lookup': return lookup_(body);
      case 'update': return withLock_(function () { return updateOrder_(body); });
      case 'cancel': return withLock_(function () { return cancelOrder_(body); });
      case 'requestCancel': return withLock_(function () { return requestCancel_(body); });
      case 'adminOrders': requireAdmin_(body); return adminOrders_();
      case 'adminDeposits': requireAdmin_(body); return withLock_(function () { return adminDeposits_(body); });
      case 'adminSetStatus': requireAdmin_(body); return withLock_(function () { return adminSetStatus_(body); });
      case 'adminPickup': requireAdmin_(body); return withLock_(function () { return adminPickup_(body); });
      case 'adminSetup': requireAdmin_(body); return withLock_(function () { prepareSheets_(); return { ok: true, sheets: [SHEET_ORDERS, SHEET_DEPOSITS] }; });
      default: return fail_('unknown_action', '잘못된 요청입니다.');
    }
  } catch (err) {
    if (err && err.userError) return fail_(err.code, err.message);
    console.error(err && err.stack || err);
    return fail_('server', '잠시 후 다시 시도해 주세요.');
  }
}

// ---------- 손님 기능 ----------

function info_() {
  var orders = readOrders_();
  return {
    ok: true,
    phase: phase_(),
    remaining: remaining_(orders),
    cap: CONFIG.CAP,
    opensAt: CONFIG.OPENS_AT,
    closesAt: CONFIG.CLOSES_AT,
    cancelUntil: CONFIG.CANCEL_UNTIL,
    pickupChangeUntil: CONFIG.CANCEL_UNTIL
  };
}

function placeOrder_(body) {
  if (body.website) return fail_('rejected', '주문을 접수하지 못했습니다.');
  requireOpen_();
  var ip = requireProxy_(body);
  var name = cleanName_(body.name);
  var phone = cleanPhone_(body.phone);
  var qty = cleanQty_(body.qty);
  var pickup = cleanPickup_(body.pickup);
  if (body.agree !== true) throw userError_('agree', '개인정보 수집·이용에 동의해 주세요.');
  var oSheet = ordersSheet_(); // 시트 열기도 잠금 밖에서
  // 잠금은 짧게 기다린다. 못 받으면 busy로 돌려주고 Worker가 다시 보낸다(주문은 아직 안 만들어졌다).
  return withLock_(function () { return placeOrderLocked_(oSheet, name, phone, qty, pickup, ip); }, ORDER_LOCK_WAIT_MS);
}

function placeOrderLocked_(oSheet, name, phone, qty, pickup, ip) {
  var orders = readOrders_();
  var digits = phone.replace(/\D/g, '');
  var dup = orders.filter(function (o) { return o.status !== STATUS.CANCELLED && phoneDigits_(o.phone) === digits; });
  if (dup.length) throw userError_('duplicate', '이 전화번호로 접수된 주문이 이미 있습니다. 주문 조회에서 이름과 전화번호로 확인·수정할 수 있습니다.');

  var left = remaining_(orders);
  if (left <= 0) throw userError_('soldout', '준비한 ' + CONFIG.CAP + '세트가 모두 접수되어 선주문이 마감되었습니다.');
  if (qty > left) throw userError_('over', '남은 수량은 ' + left + '세트입니다. 개수를 줄여 다시 접수해 주세요.');
  var ipCacheKey = (TEST_MODE ? 't:' : '') + 'ip:' + ip;
  var recent = ipRecent_(ipCacheKey);
  if (recent.length >= IP_LIMIT.MAX_ORDERS) {
    throw userError_('ip_limit', '같은 인터넷 연결에서는 1시간에 ' + IP_LIMIT.MAX_ORDERS + '건까지만 주문을 받습니다. 잠시 후 다시 시도하거나 아델리드로우 오픈카톡(' + CONFIG.CONTACT.kakao + ')으로 문의해 주세요.');
  }

  var seq = orders.reduce(function (m, o) { return Math.max(m, o.seq || 0); }, 0) + 1;
  var number = pad3_(seq) + '_' + name;
  var now = now_();
  var row = [];
  row[O.number] = number; row[O.seq] = seq; row[O.name] = name; row[O.phone] = phone;
  row[O.qty] = qty; row[O.pickup] = pickupLabel_(pickup); row[O.amount] = qty * CONFIG.PRICE;
  row[O.status] = STATUS.WAITING; row[O.createdAt] = now; row[O.updatedAt] = '';
  row[O.paidAt] = ''; row[O.paidNote] = ''; row[O.requestedAt] = ''; row[O.refundBank] = '';
  row[O.refundAccount] = ''; row[O.refundHolder] = ''; row[O.memo] = '';
  row[O.changeLog] = logLine_(now, '접수 ' + qty + '세트 · ' + shortPickup_(row[O.pickup]) + ' 수령');
  row[O.pickedAt] = ''; row[O.depositBank] = ''; row[O.depositAccount] = '';
  oSheet.appendRow(row); // 서식은 prepareSheets_가 1000행까지 미리 맞춰 둔다
  recent.push(now.getTime());
  ipRecord_(ipCacheKey, recent);
  return { ok: true, order: view_(rowToOrder_(row, 0), true), remaining: left - qty };
}

function lookup_(body) {
  var order = findForLookup_(readOrders_(), body);
  // 주문번호만으로 본 조회에는 전화번호 일부·환불 계좌를 보이지 않는다(번호는 캡처·추측으로 남이 알 수 있다).
  return { ok: true, order: view_(order, !body.number) };
}

function updateOrder_(body) {
  if (!changeWindowOpen_()) throw userError_('change_closed', '수령일 변경은 12월 22일(화)까지 가능합니다. 이후에는 아델리드로우 오픈카톡(' + CONFIG.CONTACT.kakao + ')으로 문의해 주세요.');
  var orders = readOrders_();
  var order = findForChange_(orders, body);
  if (!canChangePickup_(order)) throw userError_('status', '이 주문은 수령일을 변경할 수 없습니다.');
  var qty = body.qty === undefined ? order.qty : cleanQty_(body.qty);
  var pickup = pickupLabel_(cleanPickup_(body.pickup));
  var left = remaining_(orders);
  var sheet = ordersSheet_();
  var r = order.row;
  var changes = [];
  if (qty !== order.qty) {
    if (order.status !== STATUS.WAITING) throw userError_('paid', '입금이 확인되어 수령일만 바꿀 수 있습니다. 다시 조회해 주세요.');
    if (phase_() !== 'open') throw userError_('closed', '주문 기간이 끝나 수령일만 바꿀 수 있습니다. 다시 조회해 주세요.');
    if (qty > left + order.qty) throw userError_('over', '남은 수량으로는 ' + (left + order.qty) + '세트까지 바꿀 수 있습니다.');
    changes.push('수정 개수 ' + order.qty + '→' + qty + '세트');
    sheet.getRange(r, O.qty + 1, 1, 3).setValues([[qty, pickup, qty * CONFIG.PRICE]]);
    order.qty = qty;
    order.amount = qty * CONFIG.PRICE;
  } else if (pickup !== order.pickup) {
    sheet.getRange(r, O.pickup + 1).setValue(pickup);
  }
  if (pickup !== order.pickup) changes.push('수정 수령일 ' + shortPickup_(order.pickup) + '→' + shortPickup_(pickup));
  if (changes.length) {
    order.pickup = pickup;
    sheet.getRange(r, O.updatedAt + 1).setValue(now_());
    logChange_(sheet, r, changes);
  }
  return { ok: true, order: view_(order, true), remaining: remaining_(orders) };
}

function cancelOrder_(body) {
  requireCancelWindow_();
  var orders = readOrders_();
  var order = findForChange_(orders, body);
  if (order.status === STATUS.PAID) throw userError_('paid', '입금이 확인된 주문은 ‘취소 요청’에서 환불받을 계좌를 남겨 주세요.');
  var sheet = ordersSheet_();
  sheet.getRange(order.row, O.status + 1).setValue(STATUS.CANCELLED);
  sheet.getRange(order.row, O.updatedAt + 1).setValue(now_());
  logChange_(sheet, order.row, '주문 취소 (주문자)');
  order.status = STATUS.CANCELLED;
  return { ok: true, order: view_(order, true), remaining: remaining_(orders) };
}

/** 입금 후 취소: 환불받을 계좌를 받아 '취소요청'으로 둔다. 소유자가 환불한 뒤 '취소'로 바꾼다. */
function requestCancel_(body) {
  requireCancelWindow_();
  var orders = readOrders_();
  var order = findForChange_(orders, body);
  if (order.status === STATUS.WAITING) throw userError_('waiting', '아직 입금 전인 주문입니다. ‘주문 취소’를 눌러 주세요.');
  var bank = cleanBank_(body.refundBank);
  var account = cleanAccount_(body.refundAccount);
  var holder = cleanHolder_(body.refundHolder);
  var now = now_();
  var sheet = ordersSheet_();
  sheet.getRange(order.row, O.status + 1).setValue(STATUS.REQUESTED);
  sheet.getRange(order.row, O.updatedAt + 1).setValue(now);
  sheet.getRange(order.row, O.requestedAt + 1, 1, 4).setValues([[now, bank, account, holder]]);
  logChange_(sheet, order.row, '취소 요청 · 환불 계좌 입력');
  order.status = STATUS.REQUESTED;
  order.refundBank = bank; order.refundAccount = account; order.refundHolder = holder;
  order.requestedAt = now;
  return { ok: true, order: view_(order, true) };
}

function findForLookup_(orders, body) {
  var hit, key;
  if (body.number) {
    var parsed = parseNumber_(body.number);
    key = guardKey_('name', parsed ? parsed.name : '');
    guardCheck_(key);
    hit = parsed && orders.filter(function (o) { return o.seq === parsed.seq && sameName_(o.name, parsed.name); })[0];
  } else {
    var name = cleanName_(body.name);
    var digits = cleanPhone_(body.phone).replace(/\D/g, '');
    key = guardKey_('name', name);
    guardCheck_(key);
    var mine = orders.filter(function (o) { return sameName_(o.name, name) && phoneDigits_(o.phone) === digits; });
    hit = mine.filter(function (o) { return o.status !== STATUS.CANCELLED; }).pop() || mine.pop();
  }
  if (!hit) {
    guardFail_(key);
    throw userError_('not_found', '맞는 주문을 찾지 못했습니다. 주문번호 또는 이름·전화번호를 다시 확인해 주세요.');
  }
  return hit;
}

/** 수정·취소는 주문번호와 전화번호가 모두 맞아야 한다. */
function findForChange_(orders, body) {
  var parsed = parseNumber_(body.number || '');
  var key = guardKey_('seq', parsed ? parsed.seq : '');
  guardCheck_(key);
  var digits = cleanPhone_(body.phone).replace(/\D/g, '');
  var order = parsed && orders.filter(function (o) {
    return o.seq === parsed.seq && sameName_(o.name, parsed.name) && phoneDigits_(o.phone) === digits;
  })[0];
  if (!order) {
    guardFail_(key);
    throw userError_('not_found', '주문번호와 전화번호가 맞지 않습니다.');
  }
  if (order.status === STATUS.PICKED) throw userError_('picked', '이미 현장에서 수령한 주문입니다. 문의는 아델리드로우 오픈카톡(' + CONFIG.CONTACT.kakao + ')으로 해 주세요.');
  if (order.status === STATUS.REQUESTED) throw userError_('requested', '이미 취소 요청을 받았습니다. 확인 후 환불해 드리겠습니다.');
  if (order.status === STATUS.CANCELLED) throw userError_('cancelled', '이미 취소된 주문입니다.');
  return order;
}

// ---------- 관리자 (시트 메뉴 또는 ADMIN_KEY) ----------

function onOpen() {
  SpreadsheetApp.getUi().createMenu('아델리 선주문')
    .addItem('입금내역 매칭', 'menuMatchDeposits')
    .addItem('시트 초기 설정', 'setup')
    .addToUi();
}

/**
 * 시트를 손으로 고칠 때(독립 실행형은 setup이 설치하는 트리거로 불린다)
 *  - 주문 시트 상태를 '입금완료'로 바꾸면 입금확인시각을 채운다.
 *  - 주문 시트의 칸 하나를 고치면 변경기록에 '시트 수정 …'을 남긴다.
 *  - 입금내역 시트에 거래를 붙여 넣거나 수동 주문번호를 적으면 바로 매칭한다.
 */
function onEdit(e) {
  var range = e && e.range;
  if (!range || range.getRow() < 2) return;
  var name = range.getSheet().getName();
  if (name === TEST_SHEETS.orders || name === TEST_SHEETS.deposits) {
    if (!TEST_MODE) return withTestSheets_(function () { return onEdit(e); });
  }
  if (name === SHEET_ORDERS) {
    if (range.getNumRows() !== 1 || range.getNumColumns() !== 1) return;
    var col = range.getColumn() - 1;
    var sheet = range.getSheet();
    if (col === O.status) {
      var paidAt = sheet.getRange(range.getRow(), O.paidAt + 1);
      if (e.value === STATUS.PAID && !paidAt.getValue()) paidAt.setValue(now_());
      var pickedAt = sheet.getRange(range.getRow(), O.pickedAt + 1);
      if (e.value === STATUS.PICKED && !pickedAt.getValue()) pickedAt.setValue(now_());
    }
    // 손으로 고친 칸도 기록한다(메모·변경기록 칸 자체는 빼고).
    if (col === O.memo || col === O.changeLog || col >= ORDER_HEADERS.length) return;
    if (!sheet.getRange(range.getRow(), O.number + 1).getValue()) return;
    var before = e.oldValue == null ? '' : String(e.oldValue);
    var after = e.value == null ? '' : String(e.value);
    if (before === after) return;
    logChange_(sheet, range.getRow(), '시트 수정 ' + ORDER_HEADERS[col] + ' ' + (before || '(빈칸)') + '→' + (after || '(빈칸)'));
  } else if (name === SHEET_DEPOSITS) {
    if (range.getColumn() > D.manual + 1) return;
    withLock_(function () { return matchDeposits_(); });
  }
}

function menuMatchDeposits() {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var s = matchDeposits_();
    SpreadsheetApp.getUi().alert('입금내역 매칭', '입금완료로 바꾼 주문 ' + s.applied + '건 · 확인이 필요한 입금 ' + s.review + '건', SpreadsheetApp.getUi().ButtonSet.OK);
  } finally {
    lock.releaseLock();
  }
}

function adminOrders_() {
  var orders = readOrders_();
  return {
    ok: true,
    remaining: remaining_(orders),
    orders: orders.map(function (o) {
      return { number: o.number, name: o.name, phone: o.phone, qty: o.qty, pickup: o.pickup, amount: o.amount, status: o.status, createdAt: fmt_(o.createdAt), paidAt: fmt_(o.paidAt), paidNote: o.paidNote, requestedAt: fmt_(o.requestedAt), pickedAt: fmt_(o.pickedAt), depositBank: o.depositBank, depositAccount: o.depositAccount, refundAccount: o.refundAccount, refund: o.refundAccount ? [o.refundBank, o.refundAccount, o.refundHolder].join(' ') : '' };
    })
  };
}

/** rows: [{at, name, amount}] — 같은 거래(일시·입금자·금액)는 한 번만 들어간다. */
function adminDeposits_(body) {
  var rows = Array.isArray(body.rows) ? body.rows : [];
  var sheet = depositsSheet_();
  var seen = {};
  readDeposits_().forEach(function (d) { seen[depositKey_(d.at, d.name, d.amount)] = true; });
  var added = 0;
  rows.forEach(function (r) {
    var amount = parseAmount_(r.amount);
    var key = depositKey_(r.at, r.name, amount);
    if (seen[key]) return;
    seen[key] = true;
    var row = [];
    row[D.at] = safeText_(r.at); row[D.name] = safeText_(r.name); row[D.amount] = amount;
    row[D.manual] = safeText_(r.manual || ''); row[D.matched] = ''; row[D.result] = ''; row[D.processedAt] = '';
    row[D.bank] = safeText_(String(r.bank || '').trim()); row[D.account] = safeText_(String(r.account || '').trim());
    sheet.appendRow(row);
    added++;
  });
  var summary = matchDeposits_();
  summary.ok = true;
  summary.added = added;
  return summary;
}

function adminSetStatus_(body) {
  var orders = readOrders_();
  var parsed = parseNumber_(body.number || '');
  var order = parsed && orders.filter(function (o) { return o.seq === parsed.seq && (!parsed.name || sameName_(o.name, parsed.name)); })[0];
  if (!order) throw userError_('not_found', '주문을 찾지 못했습니다.');
  var status = body.status;
  if (ALL_STATUS.indexOf(status) < 0) throw userError_('status', '상태는 ' + ALL_STATUS.join('·') + ' 중 하나입니다.');
  if (status !== STATUS.CANCELLED && order.status === STATUS.CANCELLED && order.qty > remaining_(orders)) {
    throw userError_('over', '남은 수량이 부족해 취소를 되돌릴 수 없습니다.');
  }
  var sheet = ordersSheet_();
  sheet.getRange(order.row, O.status + 1).setValue(status);
  if (status === STATUS.PAID && !order.paidAt) sheet.getRange(order.row, O.paidAt + 1).setValue(now_());
  if (status === STATUS.PICKED && !order.pickedAt) sheet.getRange(order.row, O.pickedAt + 1).setValue(now_());
  if (body.note) sheet.getRange(order.row, O.paidNote + 1).setValue(safeText_(body.note));
  logChange_(sheet, order.row, '상태 ' + order.status + '→' + status + ' (관리 도구)' + (body.note ? ' · ' + body.note : ''));
  return { ok: true, number: order.number, status: status };
}

/**
 * 현장 수령: 주문 순번(또는 주문번호)과 손님이 알려 준 전화번호 전체가 맞고 입금완료일 때만 수령완료로 바꾼다.
 * 이미 수령했거나 입금 전·취소된 주문은 거절해 같은 주문을 두 번 내주지 않게 한다.
 */
function adminPickup_(body) {
  var orders = readOrders_();
  var parsed = parseNumber_(body.number || '');
  var order = parsed && orders.filter(function (o) { return o.seq === parsed.seq && (!parsed.name || sameName_(o.name, parsed.name)); })[0];
  if (!order) throw userError_('not_found', '주문을 찾지 못했습니다.');
  var digits = String(body.phone || '').replace(/\D/g, '');
  if (!digits || phoneDigits_(order.phone) !== digits) throw userError_('mismatch', order.number + ': 전화번호가 맞지 않습니다. 내주지 마세요.');
  if (order.status === STATUS.PICKED) throw userError_('picked', order.number + ': 이미 ' + fmt_(order.pickedAt) + '에 수령했습니다. 내주지 마세요.');
  if (order.status !== STATUS.PAID) throw userError_('not_paid', order.number + ': 상태가 ' + order.status + '입니다. 입금완료 주문만 내줍니다.');
  var now = now_();
  var sheet = ordersSheet_();
  sheet.getRange(order.row, O.status + 1).setValue(STATUS.PICKED);
  sheet.getRange(order.row, O.pickedAt + 1).setValue(now);
  logChange_(sheet, order.row, '현장 수령 ' + order.qty + '세트 (관리 도구)' + (body.note ? ' · ' + body.note : ''));
  var today = Utilities.formatDate(now, CONFIG.TZ, 'M월 d일');
  return {
    ok: true, number: order.number, name: order.name, qty: order.qty, pickup: order.pickup, status: STATUS.PICKED,
    otherDay: order.pickup.indexOf(today + ' ') !== 0
  };
}

/**
 * 입금내역의 미처리 행(결과가 비었거나 '확인 필요')을 주문과 맞춘다.
 *  1) 수동 주문번호가 있으면 그 주문으로 확정한다.
 *  2) 입금자명에 주문 순번이 있고 금액이 맞으면 입금완료.
 *  3) 순번이 없으면 이름이 같은 입금대기 주문이 하나이고 금액이 맞을 때 입금완료.
 *  그 밖에는 결과에 '확인 필요: …'를 남기고 주문은 바꾸지 않는다.
 */
function matchDeposits_() {
  var orders = readOrders_();
  var deposits = readDeposits_();
  var oSheet = ordersSheet_();
  var dSheet = depositsSheet_();
  var applied = 0, review = 0, results = [];
  deposits.forEach(function (d) {
    if (d.result && d.result.indexOf('확인 필요') !== 0) return;
    if (!d.amount || !String(d.name).trim()) return; // 아직 입력 중인 행
    var out = decideDeposit_(d, orders);
    var now = now_();
    if (out.order) {
      var o = out.order;
      o.status = STATUS.PAID;
      o.paidAt = now;
      o.paidNote = (d.at ? d.at + ' · ' : '') + d.name + ' · ' + won_(d.amount);
      oSheet.getRange(o.row, O.status + 1).setValue(STATUS.PAID);
      oSheet.getRange(o.row, O.paidAt + 1).setValue(now);
      oSheet.getRange(o.row, O.paidNote + 1).setValue(safeText_(o.paidNote));
      if (d.bank || d.account) {
        o.depositBank = stackLine_(o.depositBank, d.bank || '-');
        o.depositAccount = stackLine_(o.depositAccount, d.account || '-');
        oSheet.getRange(o.row, O.depositBank + 1, 1, 2).setValues([[safeText_(o.depositBank), safeText_(o.depositAccount)]]);
      }
      logChange_(oSheet, o.row, '입금 확인 ' + won_(d.amount) + ' · ' + out.result);
      applied++;
    } else if (out.result.indexOf('확인 필요') === 0) {
      review++;
    }
    dSheet.getRange(d.row, D.matched + 1, 1, 3).setValues([[out.order ? out.order.number : (out.candidate || ''), out.result, now]]);
    results.push({ at: d.at, name: d.name, amount: d.amount, number: out.order ? out.order.number : (out.candidate || ''), result: out.result });
  });
  return { applied: applied, review: review, results: results };
}

function statusNote_(status) {
  return { '입금완료': '이미 입금완료된 주문 (중복 입금?)', '수령완료': '이미 수령한 주문', '취소요청': '취소 요청된 주문', '취소': '취소된 주문' }[status] || status;
}

function decideDeposit_(d, orders) {
  if (!(d.amount > 0)) return { result: '제외: 입금 아님' };
  var byNumber = function (o) { return o.number; };
  if (d.manual) {
    var p = parseNumber_(d.manual);
    var m = p && orders.filter(function (o) { return o.seq === p.seq && (!p.name || sameName_(o.name, p.name)); })[0];
    if (!m) return { result: '확인 필요: 수동 주문번호에 맞는 주문 없음' };
    if (m.status === STATUS.PAID) return { candidate: m.number, result: '확인 필요: 이미 입금완료된 주문' };
    if (m.status !== STATUS.WAITING) return { candidate: m.number, result: '확인 필요: ' + statusNote_(m.status) };
    return { order: m, result: m.amount === d.amount ? '수동 매칭' : '수동 매칭 (금액 다름: 주문 ' + won_(m.amount) + ')' };
  }
  var text = String(d.name || '').replace(/\s+/g, '');
  var letters = text.replace(/[^\p{L}]/gu, '');
  var seqs = (text.match(/\d+/g) || []).map(Number).filter(function (n) { return n > 0 && n < 10000; });
  var cands = [];
  if (seqs.length) {
    cands = orders.filter(function (o) {
      if (seqs.indexOf(o.seq) < 0) return false;
      if (!letters) return true;
      var n = o.name.replace(/\s+/g, '');
      return n.indexOf(letters) >= 0 || letters.indexOf(n) >= 0;
    });
  }
  var how = '번호';
  if (!cands.length && letters) {
    how = '이름·금액';
    cands = orders.filter(function (o) { return o.name.replace(/\s+/g, '') === letters && o.status !== STATUS.CANCELLED; });
  }
  if (!cands.length) return { result: '확인 필요: 맞는 주문 없음' };
  var waiting = cands.filter(function (o) { return o.status === STATUS.WAITING; });
  if (!waiting.length) {
    return { candidate: cands.map(byNumber).join(', '), result: '확인 필요: ' + statusNote_(cands[0].status) };
  }
  var exact = waiting.filter(function (o) { return o.amount === d.amount; });
  if (exact.length === 1) return { order: exact[0], result: '자동 매칭 (' + how + ')' };
  if (exact.length > 1) return { candidate: exact.map(byNumber).join(', '), result: '확인 필요: 후보 여러 건' };
  return { candidate: waiting.map(byNumber).join(', '), result: '확인 필요: 금액 다름 (주문 ' + waiting.map(function (o) { return won_(o.amount); }).join(', ') + ')' };
}

// ---------- 설치 확인 ----------

/**
 * 편집기에서 한 번 실행: 임시 시트(_test_주문·_test_입금내역)에서 주문 → 조회 → 수정 → 입금 매칭 →
 * 취소 요청 → 취소를 실제 시트로 돌려 보고 임시 시트를 지운다. 운영 시트는 건드리지 않는다.
 */
function selfTest() {
  var ss = ss_();
  var keep = { orders: SHEET_ORDERS, deposits: SHEET_DEPOSITS, now: now_ };
  SHEET_ORDERS = '_test_주문';
  SHEET_DEPOSITS = '_test_입금내역';
  var clock = Date.parse('2026-12-18T10:00:00+09:00');
  now_ = function () { return new Date(clock); };
  setup();
  var log = [];
  var check = function (label, cond, detail) {
    log.push((cond ? 'PASS ' : 'FAIL ') + label + (detail ? ' — ' + JSON.stringify(detail) : ''));
    if (!cond) throw new Error('selfTest failed: ' + label + ' ' + JSON.stringify(detail));
  };
  // 주문은 Worker가 붙이는 값(PROXY_KEY·clientIp)이 있어야 받는다. 문서용 IP(192.0.2.1)를 쓴다.
  var proxy = { proxyKey: PropertiesService.getScriptProperties().getProperty('PROXY_KEY'), clientIp: '192.0.2.1' };
  var orderBody = function (o) { return Object.assign({ action: 'order' }, proxy, o); };
  try {
    check('Worker 없이 직접 주문 거절', handle_({ action: 'order', name: '테스트', phone: '010-0000-0001', qty: 2, pickup: '2026-12-26', agree: true }).error === 'proxy');
    var r = handle_(orderBody({ name: '테스트', phone: '010-0000-0001', qty: 2, pickup: '2026-12-26', agree: true }));
    check('주문 접수', r.ok && r.order.number === '001_테스트' && r.order.amount === 71000, r);
    var row = ordersSheet_().getRange(2, 1, 1, ORDER_HEADERS.length).getValues()[0];
    check('시트 텍스트 열 유지', row[O.phone] === '010-0000-0001' && row[O.pickup] === '12월 26일 (토)' && row[O.createdAt] instanceof Date, row);
    check('중복 전화번호 거절', handle_(orderBody({ name: '다른', phone: '01000000001', qty: 1, pickup: '2026-12-24', agree: true })).error === 'duplicate');
    check('번호로 조회', handle_({ action: 'lookup', number: '001_테스트' }).order.status === STATUS.WAITING);
    var u = handle_({ action: 'update', number: '001_테스트', phone: '01000000001', qty: 1, pickup: '2026-12-24' });
    check('수정', u.ok && u.order.amount === 35500 && u.remaining === CONFIG.CAP - 1, u);
    var logCell = String(ordersSheet_().getRange(2, O.changeLog + 1).getValue());
    check('변경기록', logCell.split('\n').length === 3 && logCell.indexOf('개수 2→1세트') > 0, logCell);
    var m = handle_({ action: 'adminDeposits', key: PropertiesService.getScriptProperties().getProperty('ADMIN_KEY'), rows: [{ at: '2026-12-18 20:00', name: '001_테스트', amount: 35500 }] });
    check('입금 매칭 (ADMIN_KEY 필요)', m.ok && m.applied === 1, m);
    var paid = handle_({ action: 'lookup', name: '테스트', phone: '010-0000-0001' }).order;
    check('입금완료 표시', paid.status === STATUS.PAID && paid.refundable === true, paid);
    check('번호 조회는 전화번호 숨김', handle_({ action: 'lookup', number: '001_테스트' }).order.phoneMasked === '');
    var key = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
    check('수령 처리는 전화번호가 맞아야 함', handle_({ action: 'adminPickup', key: key, number: '001', phone: '01000000009' }).error === 'mismatch');
    var rc = handle_({ action: 'requestCancel', number: '001_테스트', phone: '01000000001', refundBank: '토스뱅크', refundAccount: '1000-0000-0000', refundHolder: '테스트' });
    check('취소 요청', rc.ok && rc.order.status === STATUS.REQUESTED, rc);
    clock = Date.parse('2026-12-23T00:00:00+09:00');
    check('화요일 뒤 취소 막힘', handle_({ action: 'cancel', number: '001_테스트', phone: '01000000001' }).error === 'cancel_closed');
    log.push('ALL PASS');
  } finally {
    SHEET_ORDERS = keep.orders;
    SHEET_DEPOSITS = keep.deposits;
    now_ = keep.now;
    ['_test_주문', '_test_입금내역'].forEach(function (n) { var sh = ss.getSheetByName(n); if (sh) ss.deleteSheet(sh); });
    console.log(log.join('\n'));
  }
  return log;
}

// ---------- 시트 ----------

/** 처음 한 번 실행: 시트·머리글·드롭다운·서식을 만든다. 이미 있으면 건드리지 않는다. */
function setup() {
  ss_().setSpreadsheetTimeZone(CONFIG.TZ);
  prepareSheets_();
  var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (id && typeof ScriptApp !== 'undefined') {
    var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'onEdit'; });
    if (!has) ScriptApp.newTrigger('onEdit').forSpreadsheet(id).onEdit().create();
  }
}

/** 현재 SHEET_ORDERS·SHEET_DEPOSITS 이름으로 탭·머리글·서식·드롭다운을 만든다. */
function prepareSheets_() {
  var ss = ss_();
  var orders = ss.getSheetByName(SHEET_ORDERS) || ss.insertSheet(SHEET_ORDERS);
  var deposits = ss.getSheetByName(SHEET_DEPOSITS) || ss.insertSheet(SHEET_DEPOSITS);
  initSheet_(orders, ORDER_HEADERS);
  initSheet_(deposits, DEPOSIT_HEADERS);
  orders.getRange(2, O.number + 1, 1000, 1).setNumberFormat('@');
  orders.getRange(2, O.phone + 1, 1000, 1).setNumberFormat('@');
  orders.getRange(2, O.pickup + 1, 1000, 1).setNumberFormat('@');
  orders.getRange(2, O.amount + 1, 1000, 1).setNumberFormat('#,##0');
  orders.getRange(2, O.createdAt + 1, 1000, 3).setNumberFormat('yyyy-mm-dd hh:mm:ss');
  orders.getRange(2, O.status + 1, 1000, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(ALL_STATUS, true).build());
  orders.getRange(2, O.requestedAt + 1, 1000, 1).setNumberFormat('yyyy-mm-dd hh:mm:ss');
  orders.getRange(2, O.refundBank + 1, 1000, 3).setNumberFormat('@');
  orders.getRange(2, O.pickedAt + 1, 1000, 1).setNumberFormat('yyyy-mm-dd hh:mm:ss');
  orders.getRange(2, O.depositBank + 1, 1000, 2).setNumberFormat('@');
  deposits.getRange(2, D.bank + 1, 1000, 2).setNumberFormat('@');
  deposits.getRange(2, D.at + 1, 1000, 2).setNumberFormat('@');
  deposits.getRange(2, D.amount + 1, 1000, 1).setNumberFormat('#,##0');
  deposits.getRange(2, D.manual + 1, 1000, 1).setNumberFormat('@');
  layout_(orders, ORDER_WIDTHS);
  layout_(deposits, DEPOSIT_WIDTHS);
}

// 열 너비(px). 모든 칸을 줄바꿈(wrap)으로 두어 긴 글이 옆 칸에 가려 잘리지 않게 하고,
// 변경기록처럼 여러 줄이 되는 칸 때문에 행이 높아져도 위쪽 정렬로 같은 줄을 읽기 쉽게 한다.
var ORDER_WIDTHS = [130, 48, 80, 115, 48, 105, 80, 80, 150, 150, 150, 230, 150, 90, 140, 80, 200, 340, 150, 90, 150];
var DEPOSIT_WIDTHS = [150, 150, 80, 105, 140, 280, 150, 90, 150];

function layout_(sheet, widths) {
  widths.forEach(function (w, i) { sheet.setColumnWidth(i + 1, w); });
  sheet.getRange(1, 1, sheet.getMaxRows(), widths.length)
    .setVerticalAlignment('top').setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP);
  sheet.getRange(1, 1, 1, widths.length).setFontWeight('bold').setVerticalAlignment('middle');
}

var SS_ = null; // 한 실행 안에서 openById를 한 번만(느린 호출)
function ss_() {
  if (SS_) return SS_;
  var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  SS_ = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  return SS_;
}

function initSheet_(sheet, headers) {
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  } else {
    // 나중에 추가된 열(예: 변경기록)의 머리글만 채운다. 이미 있는 머리글과 데이터는 그대로 둔다.
    var head = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
    headers.forEach(function (h, i) { if (!head[i]) sheet.getRange(1, i + 1).setValue(h).setFontWeight('bold'); });
  }
  sheet.setFrozenRows(1);
}

/**
 * 변경기록 칸에 '12/19 21:03 내용'을 덧붙인다(최근 기록이 아래). 바뀐 항목 하나가 한 줄이라
 * 칸 너비 안에서 문장이 중간에 꺾이지 않는다. 참고용이라 실패해도 주문 처리는 계속한다.
 */
function logChange_(sheet, row, texts) {
  try {
    var cell = sheet.getRange(row, O.changeLog + 1);
    var prev = String(cell.getValue() || '');
    var at = now_();
    var lines = [].concat(texts).map(function (t) { return logLine_(at, t); });
    cell.setValue((prev ? prev + '\n' : '') + lines.join('\n'));
  } catch (err) {
    console.error('변경기록 실패: ' + (err && err.message));
  }
}
function logLine_(date, text) { return safeText_(Utilities.formatDate(date, CONFIG.TZ, 'M/d HH:mm') + ' ' + text); }
function shortPickup_(label) { return String(label).replace(/(\d+)월 (\d+)일 \((.)\)/, '$1/$2($3)'); }

function ordersSheet_() { return sheet_(SHEET_ORDERS, ORDER_HEADERS); }
function depositsSheet_() { return sheet_(SHEET_DEPOSITS, DEPOSIT_HEADERS); }

function sheet_(name, headers) {
  var ss = ss_();
  var sheet = ss.getSheetByName(name);
  if (!sheet) { sheet = ss.insertSheet(name); initSheet_(sheet, headers); }
  return sheet;
}

function readOrders_() {
  var values = ordersSheet_().getDataRange().getValues();
  var out = [];
  for (var i = 1; i < values.length; i++) {
    if (!values[i][O.number]) continue;
    out.push(rowToOrder_(values[i], i + 1));
  }
  return out;
}

function rowToOrder_(v, row) {
  return {
    row: row,
    number: String(v[O.number]),
    seq: Number(v[O.seq]) || 0,
    name: String(v[O.name]),
    phone: String(v[O.phone]),
    qty: Number(v[O.qty]) || 0,
    pickup: String(v[O.pickup]),
    amount: Number(v[O.amount]) || 0,
    status: String(v[O.status]) || STATUS.WAITING,
    createdAt: v[O.createdAt],
    updatedAt: v[O.updatedAt],
    paidAt: v[O.paidAt],
    paidNote: String(v[O.paidNote] || ''),
    requestedAt: v[O.requestedAt],
    refundBank: String(v[O.refundBank] || ''),
    refundAccount: String(v[O.refundAccount] || ''),
    refundHolder: String(v[O.refundHolder] || ''),
    pickedAt: v[O.pickedAt],
    depositBank: String(v[O.depositBank] || ''),
    depositAccount: String(v[O.depositAccount] || '')
  };
}

function readDeposits_() {
  var values = depositsSheet_().getDataRange().getValues();
  var out = [];
  for (var i = 1; i < values.length; i++) {
    var v = values[i];
    if (!v[D.name] && !v[D.amount]) continue;
    out.push({
      row: i + 1,
      at: v[D.at] instanceof Date ? fmt_(v[D.at]) : String(v[D.at] || ''),
      name: String(v[D.name] || ''),
      amount: parseAmount_(v[D.amount]),
      manual: String(v[D.manual] || '').trim(),
      result: String(v[D.result] || ''),
      bank: String(v[D.bank] || '').trim(),
      account: String(v[D.account] || '').trim()
    });
  }
  return out;
}

// ---------- 도움 함수 ----------

function now_() { return new Date(); }

function phase_() {
  if (TEST_MODE) return 'open';
  var t = now_().getTime();
  if (t < Date.parse(CONFIG.OPENS_AT)) return 'before';
  if (t >= Date.parse(CONFIG.CLOSES_AT)) return 'closed';
  return 'open';
}

function requireOpen_() {
  var p = phase_();
  if (p === 'before') throw userError_('not_open', '선주문은 12월 17일(목) 21시에 시작합니다.');
  if (p === 'closed') throw userError_('closed', '선주문이 마감되었습니다. 주문 조회는 계속 할 수 있습니다.');
}

function changeWindowOpen_() {
  if (TEST_MODE) return true;
  var t = now_().getTime();
  return t >= Date.parse(CONFIG.OPENS_AT) && t < Date.parse(CONFIG.CANCEL_UNTIL);
}

function canChangePickup_(order) {
  return order.status === STATUS.WAITING || order.status === STATUS.PAID;
}

function requireCancelWindow_() {
  if (!changeWindowOpen_()) throw userError_('cancel_closed', '취소·취소 요청은 12월 22일(화)까지 받았습니다. 개별 문의는 아델리드로우 오픈카톡(' + CONFIG.CONTACT.kakao + ')으로 해 주세요.');
}

function remaining_(orders) {
  var used = orders.reduce(function (s, o) { return o.status === STATUS.CANCELLED ? s : s + o.qty; }, 0);
  return Math.max(0, CONFIG.CAP - used);
}

/** withPhone: 전화번호를 아는 사람(주문자 본인 확인을 거친 요청)에게만 전화번호 일부·환불 계좌를 보인다. */
function view_(o, withPhone) {
  var editable = o.status === STATUS.WAITING && phase_() === 'open';
  var canChange = changeWindowOpen_();
  var label = STATUS_LABEL[o.status] || o.status;
  if (o.status === STATUS.CANCELLED && o.paidAt) label = '취소됨 · 환불 완료';
  return {
    number: o.number,
    name: o.name,
    phoneMasked: withPhone ? maskPhone_(o.phone) : '',
    qty: o.qty,
    pickup: o.pickup,
    amount: o.amount,
    status: o.status,
    statusLabel: label,
    createdAt: fmt_(o.createdAt),
    paidAt: fmt_(o.paidAt),
    pickedAt: fmt_(o.pickedAt),
    editable: editable,
    pickupEditable: canChange && canChangePickup_(o),
    cancellable: o.status === STATUS.WAITING && canChange,
    refundable: o.status === STATUS.PAID && canChange,
    refund: withPhone && o.refundAccount ? o.refundBank + ' ' + maskAccount_(o.refundAccount) + ' (' + o.refundHolder + ')' : '',
    requestedAt: fmt_(o.requestedAt),
    bank: CONFIG.BANK
  };
}

function cleanName_(v) {
  var s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  if (!s) throw userError_('name', '이름을 입력해 주세요.');
  if (s.length > 20 || !/^\p{L}[\p{L}\p{M} .·'-]*$/u.test(s)) throw userError_('name', '이름은 글자로 20자까지 입력해 주세요.');
  return s;
}

function cleanPhone_(v) {
  var d = String(v == null ? '' : v).replace(/\D/g, '');
  if (!/^01[016789]\d{7,8}$/.test(d)) throw userError_('phone', '휴대폰 번호를 정확히 입력해 주세요. (예: 010-1234-5678)');
  return d.length === 11 ? d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7) : d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
}

function cleanBank_(v) {
  var s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  if (!s || s.length > 20 || !/^[\p{L}\d][\p{L}\d .()·-]*$/u.test(s)) throw userError_('refund_bank', '환불받을 은행 이름을 입력해 주세요.');
  return s;
}

function cleanAccount_(v) {
  var s = String(v == null ? '' : v).replace(/\s+/g, '').trim();
  var digits = s.replace(/\D/g, '');
  if (!/^\d[\d-]*$/.test(s) || digits.length < 8 || digits.length > 20) throw userError_('refund_account', '환불받을 계좌번호를 숫자로 정확히 입력해 주세요.');
  return s;
}

function cleanHolder_(v) {
  try { return cleanName_(v); } catch (e) { throw userError_('refund_holder', '예금주 이름을 입력해 주세요.'); }
}

function maskAccount_(a) { var d = String(a).replace(/\D/g, ''); return '****' + d.slice(-4); }

function cleanQty_(v) {
  var n = Number(v);
  if (!(n >= 1 && n <= CONFIG.MAX_PER_PERSON) || Math.floor(n) !== n) throw userError_('qty', '개수는 1~' + CONFIG.MAX_PER_PERSON + '세트 중에서 골라 주세요.');
  return n;
}

function cleanPickup_(v) {
  var hit = CONFIG.PICKUP_DATES.filter(function (d) { return d.value === v; })[0];
  if (!hit) throw userError_('pickup', '수령일을 골라 주세요.');
  return hit.value;
}

function pickupLabel_(value) {
  return CONFIG.PICKUP_DATES.filter(function (d) { return d.value === value; })[0].label;
}

/** '001_홍길동', '001 홍길동', '1_홍길동', '001'(관리자) → {seq, name} */
function parseNumber_(v) {
  var m = String(v || '').trim().match(/^(\d{1,4})\s*[_\-\s]?\s*(.*)$/);
  if (!m) return null;
  return { seq: Number(m[1]), name: m[2].replace(/\s+/g, ' ').trim() };
}

function sameName_(a, b) { return String(a).replace(/\s+/g, '') === String(b).replace(/\s+/g, '') && String(b).trim() !== ''; }
function phoneDigits_(p) { return String(p).replace(/\D/g, ''); }
function maskPhone_(p) { var d = phoneDigits_(p); return d.slice(0, 3) + '-****-' + d.slice(-4); }
function pad3_(n) { return ('00' + n).slice(-Math.max(3, String(n).length)); }
/** 칸에 한 줄씩 쌓는다(같은 값은 다시 넣지 않음). */
function stackLine_(prev, line) {
  var lines = String(prev || '').split('\n').filter(Boolean);
  if (lines.indexOf(line) < 0) lines.push(line);
  return lines.join('\n');
}
function won_(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '원'; }
function parseAmount_(v) { if (typeof v === 'number') return v; var n = Number(String(v || '').replace(/[^\d.-]/g, '')); return isNaN(n) ? 0 : n; }
function depositKey_(at, name, amount) { return [String(at || '').trim(), String(name || '').replace(/\s+/g, ''), parseAmount_(amount)].join('|'); }
/** 시트가 수식으로 읽지 않도록 =,+,-,@ 로 시작하는 글을 막는다. */
function safeText_(v) { var s = String(v == null ? '' : v); return /^[=+\-@]/.test(s) ? "'" + s : s; }
function fmt_(d) { return d instanceof Date ? Utilities.formatDate(d, CONFIG.TZ, 'M월 d일 HH:mm') : (d ? String(d) : ''); }

// ---------- 틀린 시도 제한 (CacheService) ----------

function guardKey_(kind, id) {
  return (TEST_MODE ? 't:' : '') + 'fail:' + kind + ':' + String(id).replace(/\s+/g, '').slice(0, 40);
}
function guardCount_(key) {
  try { return Number(CacheService.getScriptCache().get(key)) || 0; } catch (err) { console.error('cache get: ' + err); return 0; }
}
function guardCheck_(key) {
  if (guardCount_(key) >= GUARD.MAX_FAILS) {
    throw userError_('locked', '확인에 여러 번 실패해 잠시 막아 두었습니다. 30분 뒤에 다시 시도하거나 아델리드로우 오픈카톡(' + CONFIG.CONTACT.kakao + ')으로 문의해 주세요.');
  }
}
function guardFail_(key) {
  // 동시에 들어온 요청끼리는 몇 번 덜 셀 수 있다(잠금 없이 세는 근사치). 무차별 대입을 막기에는 충분하다.
  try { CacheService.getScriptCache().put(key, String(guardCount_(key) + 1), GUARD.WINDOW_S); } catch (err) { console.error('cache put: ' + err); }
}

// ---------- 주문 앞단(Worker)과 IP당 주문 제한 ----------

/** Worker가 붙인 비밀 키를 확인하고 IP 키를 돌려준다. 키가 없거나 다르면(직접 호출) 주문을 받지 않는다. */
function requireProxy_(body) {
  var key = PropertiesService.getScriptProperties().getProperty('PROXY_KEY');
  var ip = ipKey_(body.clientIp);
  if (!key || key.length < 24 || body.proxyKey !== key || !ip) {
    throw userError_('proxy', '주문을 접수하지 못했습니다. 페이지를 새로고침한 뒤 다시 주문해 주세요.');
  }
  return ip;
}

/** IPv4는 그대로, IPv6는 앞 64비트(/64)로 묶는다. 한 가입자가 /64 안에서 주소를 바꿔도 같은 IP로 센다. */
function ipKey_(v) {
  var s = String(v == null ? '' : v).trim().toLowerCase();
  if (!s) return '';
  var mapped = s.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) return mapped[1];
  if (s.indexOf(':') < 0 || !/^[0-9a-f:]+$/.test(s)) return s.slice(0, 64);
  var halves = s.split('::');
  if (halves.length > 2) return s.slice(0, 64);
  var head = halves[0] ? halves[0].split(':') : [];
  var tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  var groups = head.slice();
  if (halves.length === 2) for (var i = head.length + tail.length; i < 8; i++) groups.push('0');
  groups = groups.concat(tail);
  if (groups.length !== 8) return s.slice(0, 64);
  return groups.slice(0, 4).map(function (g) { return ('0000' + g).slice(-4); }).join(':') + '::/64';
}

function ipRecent_(cacheKey) {
  try {
    var v = CacheService.getScriptCache().get(cacheKey);
    var cut = now_().getTime() - IP_LIMIT.WINDOW_S * 1000;
    return (v ? JSON.parse(v) : []).filter(function (t) { return t > cut; });
  } catch (err) {
    console.error('ip cache get: ' + err);
    return [];
  }
}

function ipRecord_(cacheKey, times) {
  try { CacheService.getScriptCache().put(cacheKey, JSON.stringify(times), IP_LIMIT.WINDOW_S); } catch (err) { console.error('ip cache put: ' + err); }
}

function requireAdmin_(body) {
  var key = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  if (!key || key.length < 24 || body.key !== key) throw userError_('forbidden', '권한이 없습니다.');
}

function withLock_(fn, waitMs) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(waitMs || 20000);
  } catch (err) {
    throw userError_('busy', '주문이 몰리고 있습니다. 잠시 후 다시 눌러 주세요.');
  }
  try {
    return fn();
  } finally {
    // 잠금을 풀기 전에 쓴 내용을 확정한다. 안 하면 다음 실행이 직전 주문을 못 보고 같은 순번·초과 접수를 할 수 있다.
    try { SpreadsheetApp.flush(); } catch (err) { console.error('flush: ' + err); }
    lock.releaseLock();
  }
}

function userError_(code, message) { var e = new Error(message); e.userError = true; e.code = code; return e; }
function fail_(code, message) { return { ok: false, error: code, message: message }; }
function json_(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }
