/* 선주문 페이지 동작. 서버(Apps Script)가 기간·한도·중복을 최종 판단하고, 여기서는 안내만 한다. */
(function () {
  'use strict';
  var C = window.PREORDER_CONFIG;
  var API = C.api;
  // 주문 접수(IP 확인·몰릴 때 자동 재시도)와 남은 수량 확인(캐시)은 Worker를 거친다. 조회·수정·취소는 Apps Script로 바로 간다.
  var ORDER_API = C.orderApi || C.api;
  // 로컬 확인용: localhost에서만 ?api=… 로 모의 서버를 쓴다(운영 주소에선 무시). 모의 서버가 Worker 역할도 한다.
  var qs = new URLSearchParams(location.search);
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && qs.get('api')) API = ORDER_API = qs.get('api');

  // 주문 시작 전 소유자 확인용: ?test=1 이면 서버가 테스트 탭에만 쓴다(주문이 열리는 12/17 21시부터 서버가 막음).
  var TEST = qs.get('test') === '1';
  var STORE_KEY = TEST ? 'adelie-preorder-test-number' : 'adelie-preorder-number';
  var $ = function (id) { return document.getElementById(id); };
  var won = function (n) { return Number(n).toLocaleString('ko-KR') + '원'; };
  // phase: 서버가 마지막으로 알려 준 단계. phaseAsked: 그 답을 물어볼 때 기기 시계로 본 단계.
  var state = { phase: null, phaseAsked: null, remaining: null, lookupPhone: '' };

  // ---------- 서버 ----------
  function api(body) {
    if (!API) return Promise.resolve({ ok: false, error: 'not_ready', message: '주문 접수 준비 중입니다. 잠시 후 다시 들어와 주세요.' });
    if (TEST) body = Object.assign({ test: true }, body);
    return fetch(body.action === 'order' || body.action === 'info' ? ORDER_API : API, { method: 'POST', body: JSON.stringify(body), redirect: 'follow' })
      .then(function (r) { return r.json(); })
      .catch(function () { return { ok: false, error: 'network', message: '연결이 잠시 불안정합니다. 다시 눌러 주세요.' }; });
  }

  var OPENS = Date.parse(C.opensAt), CLOSES = Date.parse(C.closesAt);
  var RANK = { before: 0, open: 1, closed: 2 };
  function localPhase() {
    var t = Date.now();
    if (t < OPENS) return 'before';
    if (t >= CLOSES) return 'closed';
    return 'open';
  }
  // 서버 답을 따르되, 물어본 뒤 기기 시계로 열림·마감 시각을 넘었으면 다음 답을 기다리지 않고 바로 바꾼다.
  function currentPhase() {
    var local = localPhase();
    return state.phase && state.phaseAsked === local ? state.phase : local;
  }

  // ---------- 남은 수량 · 기간 ----------
  function renderStock() {
    var phase = currentPhase();
    var left = state.remaining;
    var value = $('stock-value'), bar = $('stock-bar'), note = $('phase-note');
    if (left == null) {
      value.textContent = API ? '남은 수량 확인 중…' : '준비 중';
    } else {
      value.textContent = phase === 'closed' ? '마감' : left > 0 ? '남은 수량 ' + left + '세트' : '모두 접수되었습니다';
      bar.style.width = Math.max(0, Math.min(100, (left / C.cap) * 100)) + '%';
    }
    var msg = '';
    if (!API) msg = '주문 접수 준비 중입니다.';
    else if (phase === 'before') msg = '선주문은 12월 17일(목) 21시에 열립니다.';
    else if (phase === 'closed') msg = '선주문이 마감되었습니다. 주문 조회는 계속 할 수 있습니다.';
    else if (left === 0) msg = '준비한 수량이 모두 접수되었습니다. 주문 조회는 계속 할 수 있습니다.';
    note.textContent = msg;
    note.hidden = !msg;
    // 수량 줄을 숨긴 동안 안내 문구도 없으면 빈 파란 상자를 접는다.
    $('stock').classList.toggle('is-empty', !msg && value.parentNode.hidden);

    var closed = !API || phase !== 'open' || left === 0;
    var submit = $('order-submit');
    if (submit.getAttribute('aria-busy') !== 'true') { // 접수하는 중에는 그대로 둔다(답이 오면 다시 그린다)
      submit.disabled = closed;
      submit.textContent = !API ? '준비 중' : phase === 'before' ? '12월 17일 21시에 열립니다' : closed ? '선주문 마감' : '주문 접수';
    }
    document.querySelectorAll('#o-qty input').forEach(function (input) {
      input.disabled = left != null && Number(input.value) > left && left > 0;
    });
  }

  // 서버 확인은 평소 120초마다(화면이 보일 때만, Worker가 캐시). 서버가 기기 시계보다 늦게 보면(열림·마감 직후)
  // 5·10·20·40초 뒤에 다시 묻는다. 늦게 온 옛 답이 새 답을 덮지 않게 순번을 단다.
  var POLL = 120000, pollTimer = null, infoAsked = 0, infoApplied = 0, behind = 0, checkedAt = 0;
  function schedulePoll(ms) {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(function () { if (document.hidden) schedulePoll(POLL); else refreshInfo(); }, ms);
  }
  function refreshInfo() {
    if (!API) { renderStock(); return; }
    var seq = ++infoAsked, asked = localPhase();
    checkedAt = Date.now();
    schedulePoll(POLL); // 답이 오지 않아도 다음 확인은 이어진다
    api({ action: 'info' }).then(function (res) {
      if (seq < infoApplied) return;
      infoApplied = seq;
      if (res.ok) { state.phase = res.phase; state.phaseAsked = asked; state.remaining = res.remaining; }
      else if (res.error === 'test_closed') { $('test-banner').textContent = res.message; }
      renderStock();
      if (res.ok && !TEST && RANK[res.phase] < RANK[localPhase()]) schedulePoll(Math.min(POLL, 5000 * Math.pow(2, behind++)));
      else { behind = 0; schedulePoll(POLL); }
    });
  }

  // 열림·마감 시각이 되면 기기 시계로 바로 열고 닫는다. 서버 확인은 정각에 몰리지 않게 5~20초 사이에 흩어서 한다.
  var edgeTimer = null;
  function scheduleEdge() {
    clearTimeout(edgeTimer);
    var now = Date.now();
    var next = [OPENS, CLOSES].filter(function (t) { return t > now; })[0];
    if (next === undefined) return;
    edgeTimer = setTimeout(function () {
      renderStock();
      if (state.phase && state.phaseAsked !== localPhase()) schedulePoll(5000 + Math.random() * 15000);
      scheduleEdge();
    }, Math.min(next - now + 20, 0x7fffffff));
  }

  // ---------- 탭 ----------
  var tabs = [$('tab-order'), $('tab-lookup')];
  function selectTab(tab, focus) {
    tabs.forEach(function (t) {
      var on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute('aria-controls')).hidden = !on;
    });
    if (focus) tab.focus();
    history.replaceState(null, '', tab.id === 'tab-lookup' ? '#lookup' : location.pathname + location.search);
  }
  tabs.forEach(function (t, i) {
    t.addEventListener('click', function () { selectTab(t); });
    t.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); selectTab(tabs[(i + 1) % 2], true); }
    });
  });
  if (location.hash === '#lookup') selectTab(tabs[1]);

  // ---------- 입력 도움 ----------
  function formatPhone(v) {
    var d = String(v).replace(/\D/g, '').slice(0, 11);
    if (d.length < 4) return d;
    if (d.length < 8) return d.slice(0, 3) + '-' + d.slice(3);
    if (d.length === 10) return d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
    return d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7);
  }
  document.querySelectorAll('input[type=tel]').forEach(function (el) {
    el.addEventListener('input', function () { el.value = formatPhone(el.value); el.removeAttribute('aria-invalid'); });
  });
  var phoneOk = function (v) { return /^01[016789]\d{7,8}$/.test(String(v).replace(/\D/g, '')); };
  var nameOk = function (v) { var s = v.trim(); return s.length > 0 && s.length <= 20 && /^\p{L}[\p{L}\p{M} .·'-]*$/u.test(s); };

  function showError(el, msg) { el.textContent = msg || ''; el.hidden = !msg; }
  function busy(btn, on, text) {
    if (on) { btn.dataset.label = btn.textContent; btn.textContent = text; btn.setAttribute('aria-busy', 'true'); btn.disabled = true; }
    else { btn.textContent = btn.dataset.label || btn.textContent; btn.removeAttribute('aria-busy'); btn.disabled = false; }
  }

  // ---------- 주문 ----------
  var orderForm = $('order-form');
  function updateTotal() {
    var q = orderForm.querySelector('input[name=qty]:checked');
    var t = $('o-total');
    t.textContent = q ? won(Number(q.value) * C.price) : '개수를 골라 주세요';
    t.classList.toggle('is-empty', !q);
  }
  orderForm.addEventListener('change', updateTotal);

  orderForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var f = orderForm.elements;
    var qty = orderForm.querySelector('input[name=qty]:checked');
    var pickup = orderForm.querySelector('input[name=pickup]:checked');
    var problem = null, focusEl = null;
    if (!nameOk(f.name.value)) { problem = '이름을 글자로 입력해 주세요.'; focusEl = f.name; }
    else if (!phoneOk(f.phone.value)) { problem = '휴대폰 번호를 정확히 입력해 주세요. (예: 010-1234-5678)'; focusEl = f.phone; }
    else if (!qty) { problem = '개수를 골라 주세요.'; focusEl = orderForm.querySelector('input[name=qty]'); }
    else if (!pickup) { problem = '수령일을 골라 주세요.'; focusEl = orderForm.querySelector('input[name=pickup]'); }
    else if (!f.agree.checked) { problem = '개인정보 수집·이용에 동의해 주세요.'; focusEl = f.agree; }
    if (focusEl && focusEl.tagName === 'INPUT' && focusEl.type !== 'radio' && focusEl.type !== 'checkbox') focusEl.setAttribute('aria-invalid', 'true');
    showError($('order-error'), problem);
    if (problem) { focusEl.focus(); return; }

    var btn = $('order-submit');
    var askedPhase = localPhase();
    busy(btn, true, '접수하는 중…');
    // 주문이 몰리면 Worker가 차례를 기다렸다 다시 보내 1분 가까이 걸릴 수 있다. 창을 닫지 않게 알린다.
    var slowTimer = setTimeout(function () { btn.textContent = '주문이 몰려 차례대로 접수 중… 창을 닫지 마세요'; }, 5000);
    api({
      action: 'order', name: f.name.value.trim(), phone: f.phone.value, qty: Number(qty.value),
      pickup: pickup.value, agree: true, website: f.website.value
    }).then(function (res) {
      clearTimeout(slowTimer);
      busy(btn, false);
      if (!res.ok) {
        // 서버(Apps Script)의 마감 문구에는 총수량이 들어 있어, 화면에서는 수량 없는 문구로 보여 준다.
        showError($('order-error'), res.error === 'soldout' ? '준비한 수량이 모두 접수되어 선주문이 마감되었습니다.' : res.message);
        if (res.error === 'soldout') state.remaining = 0;
        if (res.error === 'closed' || res.error === 'not_open') { state.phase = res.error === 'closed' ? 'closed' : 'before'; state.phaseAsked = askedPhase; }
        renderStock();
        refreshInfo();
        return;
      }
      state.remaining = res.remaining;
      renderStock();
      try { localStorage.setItem(STORE_KEY, res.order.number); } catch (err) { /* 저장 안 돼도 주문은 끝남 */ }
      orderForm.reset();
      updateTotal();
      openDone(res.order);
    });
  });

  // 이전 HTML이 캐시에 남아 있어도 주문 조회와 수정은 계속 동작해야 한다.
  function depositorGuide() {
    var guide = document.querySelector('.po-notes .po-depositor-guide');
    return guide && guide.cloneNode(true);
  }
  $('done-depositor').parentNode.replaceChildren($('done-depositor'), depositorGuide() || '');

  function openDone(o) {
    $('done-number').textContent = o.number;
    $('done-amount').textContent = won(o.amount);
    $('done-qty').textContent = '(' + o.qty + '세트)';
    $('done-bank').textContent = o.bank.name;
    $('done-account').textContent = o.bank.account;
    $('done-holder').textContent = o.bank.holder;
    $('done-depositor').textContent = o.number + ' 또는 ' + o.name;
    $('done-pickup').textContent = o.pickup;
    $('l-number').value = o.number;
    $('done-dialog').showModal();
  }

  // ---------- 복사 ----------
  var toastTimer;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('is-shown');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('is-shown'); }, 1800);
  }
  function copy(text, label) {
    var done = function () { toast(label + '를 복사했습니다'); };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text) && done(); });
    } else if (fallbackCopy(text)) done();
  }
  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-copy-from],[data-copy]');
    if (!b) return;
    var text = b.dataset.copy || $(b.dataset.copyFrom).textContent;
    copy(text.trim(), b.dataset.copyLabel || b.textContent.replace(' 복사', ''));
  });

  // ---------- 조회 ----------
  var lookupForm = $('lookup-form');
  function lookupBy() { return lookupForm.querySelector('input[name=by]:checked').value; }
  lookupForm.addEventListener('change', function (e) {
    if (e.target.name !== 'by') return;
    var by = lookupBy();
    lookupForm.querySelectorAll('[data-by]').forEach(function (el) { el.hidden = el.dataset.by !== by; });
    showError($('lookup-error'), '');
  });
  try {
    var saved = localStorage.getItem(STORE_KEY);
    if (saved) $('l-number').value = saved;
  } catch (err) { /* 무시 */ }

  lookupForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var by = lookupBy(), body = { action: 'lookup' }, problem = null;
    if (by === 'number') {
      body.number = $('l-number').value.trim();
      if (!/^\d{1,4}\s*[_\s-]?\s*\S+/.test(body.number)) problem = '주문번호를 ‘001_홍길동’처럼 입력해 주세요.';
    } else {
      body.name = $('l-name').value.trim();
      body.phone = $('l-phone').value;
      if (!nameOk(body.name)) problem = '이름을 입력해 주세요.';
      else if (!phoneOk(body.phone)) problem = '휴대폰 번호를 정확히 입력해 주세요.';
    }
    showError($('lookup-error'), problem);
    if (problem) return;
    var btn = lookupForm.querySelector('button[type=submit]');
    busy(btn, true, '조회하는 중…');
    api(body).then(function (res) {
      busy(btn, false);
      if (!res.ok) { showError($('lookup-error'), res.message); $('lookup-result').innerHTML = ''; return; }
      state.lookupPhone = by === 'person' ? body.phone : '';
      renderResult(res.order);
    });
  });

  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'class') n.className = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }

  function renderResult(o, message) {
    var box = $('lookup-result');
    box.innerHTML = '';
    var badgeClass = { '입금대기': 'waiting', '입금완료': 'paid', '수령완료': 'picked', '취소요청': 'requested', '취소': 'cancelled' }[o.status] || 'waiting';
    var picked = o.status === '수령완료';
    var paid = o.status === '입금완료' || picked, cancelled = o.status === '취소' || o.status === '취소요청';
    var card = el('article', { class: 'po-result', 'aria-label': '주문 ' + o.number }, [
      el('div', { class: 'po-result__head' }, [
        el('span', { class: 'po-result__number', text: o.number }),
        el('span', { class: 'po-badge po-badge--' + badgeClass, text: o.statusLabel })
      ]),
      cancelled ? null : el('ol', { class: 'po-steps', 'aria-label': '진행 단계' }, [
        el('li', { class: 'is-done', text: '주문 접수' }),
        el('li', { class: paid ? 'is-done' : '', text: '입금 확인' }),
        el('li', { class: picked ? 'is-done' : '', text: '현장 수령' })
      ]),
      el('dl', { class: 'po-detail' }, [
        row('이름', o.name), o.phoneMasked ? row('전화번호', o.phoneMasked) : null, row('개수', o.qty + '세트'),
        row('수령일', o.pickup), row(paid ? '입금액' : '입금할 금액', won(o.amount)), row('접수 시각', o.createdAt),
        o.paidAt ? row('입금 확인', o.paidAt) : null,
        o.pickedAt ? row('수령', o.pickedAt) : null,
        o.requestedAt ? row('취소 요청', o.requestedAt) : null,
        o.refund ? row('환불 계좌', o.refund) : null
      ]),
      o.status === '입금대기' ? el('div', { class: 'po-result__pay' }, [
        el('b', { text: o.bank.name + ' ' + o.bank.account }), ' (예금주 ' + o.bank.holder + ')', el('br'),
        '입금자명 ', el('b', { text: o.number + ' 또는 ' + o.name }), ' · ', el('b', { text: won(o.amount) }), ' ',
        el('button', { class: 'po-copy', type: 'button', 'data-copy': o.bank.account, 'data-copy-label': '계좌번호', text: '계좌번호 복사' }),
        el('br'), depositorGuide(),
        el('br'), '주문 당일 입금이 원칙입니다.'
      ]) : null
    ]);
    var buttons = [];
    if (o.editable || o.pickupEditable) buttons.push(el('button', { class: 'ad-button ad-button--quiet', type: 'button', 'data-act': 'edit', text: o.editable ? '개수 · 수령일 바꾸기' : '수령일 바꾸기' }));
    if (o.cancellable) buttons.push(el('button', { class: 'ad-button po-danger', type: 'button', 'data-act': 'cancel', text: '주문 취소' }));
    if (o.refundable) buttons.push(el('button', { class: 'ad-button po-danger po-danger--wide', type: 'button', 'data-act': 'refund', text: '취소 요청 (환불)' }));
    if (buttons.length) {
      var actions = el('div', { class: 'po-result__actions' }, buttons);
      card.appendChild(actions);
      actions.addEventListener('click', function (e) {
        var act = e.target.closest('[data-act]');
        if (!act) return;
        if (act.dataset.act === 'edit') openEdit(card, o, actions);
        else if (act.dataset.act === 'refund') openRefund(card, o, actions);
        else askCancel(o);
      });
    }
    var late = '취소·변경은 12월 22일(화)까지 받았습니다. 개별 문의는 아델리드로우 오픈카톡(' + C.contact.kakao + ')으로 해 주세요.';
    var foot = '';
    if (o.status === '입금대기') foot = o.cancellable ? '수령일 변경과 주문 취소는 12월 22일(화)까지 가능합니다.' : late;
    else if (picked) foot = '현장에서 수령을 마친 주문입니다. 감사합니다.';
    else if (paid) foot = '수령일에 ' + C.booth + ' 부스에서 주문번호와 성함, 전화번호를 확인한 뒤 드립니다. ' + (o.refundable ? '수령일 변경과 취소 요청은 12월 22일(화)까지 가능합니다. 취소하려면 ‘취소 요청’에 환불받을 계좌를 남겨 주세요.' : late);
    else if (o.status === '취소요청') foot = '취소 요청을 받았습니다. 확인 후 남겨 주신 계좌로 환불해 드리겠습니다.';
    if (foot) card.appendChild(el('p', { class: 'po-result__foot', text: foot }));
    if (message) card.insertBefore(el('p', { class: 'po-result__foot', role: 'status', text: message, style: 'padding-top:14px;color:var(--ad-indigo);font-weight:700' }), card.children[1]);
    box.appendChild(card);
    function row(k, v) { return el('div', {}, [el('dt', { text: k }), el('dd', { text: v })]); }
  }

  function phoneField(id) {
    if (state.lookupPhone) return null;
    return el('div', { class: 'po-field' }, [
      el('label', { for: id, text: '본인 확인 · 주문할 때 쓴 휴대폰 번호' }),
      el('input', { id: id, type: 'tel', inputmode: 'numeric', autocomplete: 'tel', maxlength: '13', placeholder: '010-1234-5678' })
    ]);
  }
  function readPhone(id) { return state.lookupPhone || ($(id) ? $(id).value : ''); }
  function bindPhone(id) { var i = $(id); if (i) i.addEventListener('input', function () { i.value = formatPhone(i.value); }); }

  function openEdit(card, o, actions) {
    actions.hidden = true;
    var qtyChoices = o.editable && [1, 2, 3].map(function (n) {
      var input = el('input', { type: 'radio', name: 'e-qty', value: String(n) });
      if (n === o.qty) input.checked = true;
      return el('label', { class: 'po-choice' }, [input, el('span', {}, [el('b', { text: n + '세트' }), el('small', { text: won(n * C.price) })])]);
    });
    var pickupChoices = C.pickupDates.map(function (d) {
      var input = el('input', { type: 'radio', name: 'e-pickup', value: d.value });
      if (d.label === o.pickup) input.checked = true;
      return el('label', { class: 'po-choice' }, [input, el('span', {}, [el('b', { text: d.label.replace(/^(\d+)월 (\d+)일.*/, '$1/$2') }), el('small', { text: d.label.replace(/.*\((.)\)$/, '$1요일') })])]);
    });
    var err = el('p', { class: 'po-error', role: 'alert', hidden: '' });
    var save = el('button', { class: 'ad-button po-submit', type: 'submit', text: '바꾼 내용 저장' });
    var form = el('form', { class: 'po-form po-edit', novalidate: '' }, [
      o.editable ? el('fieldset', { class: 'po-field' }, [el('legend', { text: '개수' }), el('div', { class: 'po-choices po-choices--3' }, qtyChoices)]) : null,
      el('fieldset', { class: 'po-field' }, [el('legend', { text: '수령일' }), el('div', { class: 'po-choices po-choices--4' }, pickupChoices)]),
      phoneField('e-phone'), err,
      el('div', { class: 'po-dialog__actions' }, [el('button', { class: 'ad-button ad-button--quiet', type: 'button', 'data-act': 'close', text: '닫기' }), save])
    ]);
    card.appendChild(form);
    bindPhone('e-phone');
    (form.querySelector('input:checked') || form.querySelector('input')).focus();
    form.addEventListener('click', function (e) { if (e.target.closest('[data-act=close]')) { form.remove(); actions.hidden = false; } });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var phone = readPhone('e-phone');
      if (!phoneOk(phone)) { showError(err, '주문할 때 쓴 휴대폰 번호를 입력해 주세요.'); return; }
      var pickup = form.querySelector('input[name=e-pickup]:checked');
      if (!pickup) { showError(err, '수령일을 골라 주세요.'); return; }
      var body = { action: 'update', number: o.number, phone: phone, pickup: pickup.value };
      if (o.editable) body.qty = Number(form.querySelector('input[name=e-qty]:checked').value);
      busy(save, true, '저장하는 중…');
      api(body)
        .then(function (res) {
          busy(save, false);
          if (!res.ok) { showError(err, res.message); return; }
          state.remaining = res.remaining; renderStock();
          state.lookupPhone = phone;
          renderResult(res.order, res.order.qty === o.qty ? '수령일을 저장했습니다. ' + res.order.pickup : '바꾼 내용을 저장했습니다. 입금할 금액을 다시 확인해 주세요.');
        });
    });
  }

  function openRefund(card, o, actions) {
    actions.hidden = true;
    var field = function (id, label, attrs) {
      return el('div', { class: 'po-field' }, [el('label', { for: id, text: label }), el('input', Object.assign({ id: id }, attrs))]);
    };
    var err = el('p', { class: 'po-error', role: 'alert', hidden: '' });
    var send = el('button', { class: 'ad-button po-submit', type: 'submit', text: '취소 요청 보내기' });
    var form = el('form', { class: 'po-form po-edit', novalidate: '' }, [
      el('p', { class: 'po-hint', text: '환불받을 계좌를 남겨 주세요. 확인 후 이 계좌로 ' + won(o.amount) + '을 돌려드립니다. 12월 22일(화)까지 받습니다.' }),
      field('r-bank', '은행 이름', { autocomplete: 'off', maxlength: '20', placeholder: '예: 국민은행' }),
      field('r-account', '계좌번호', { inputmode: 'numeric', autocomplete: 'off', maxlength: '24', placeholder: '숫자만 입력해도 됩니다' }),
      field('r-holder', '예금주', { autocomplete: 'name', maxlength: '20', placeholder: o.name }),
      phoneField('r-phone'), err,
      el('div', { class: 'po-dialog__actions' }, [el('button', { class: 'ad-button ad-button--quiet', type: 'button', 'data-act': 'close', text: '닫기' }), send])
    ]);
    card.appendChild(form);
    bindPhone('r-phone');
    $('r-bank').focus();
    form.addEventListener('click', function (e) { if (e.target.closest('[data-act=close]')) { form.remove(); actions.hidden = false; } });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var bank = $('r-bank').value.trim(), account = $('r-account').value.trim(), holder = $('r-holder').value.trim();
      var phone = readPhone('r-phone');
      var problem = !bank ? '은행 이름을 입력해 주세요.' : !/^\d[\d\s-]{6,}$/.test(account) ? '계좌번호를 숫자로 정확히 입력해 주세요.' : !nameOk(holder) ? '예금주 이름을 입력해 주세요.' : !phoneOk(phone) ? '주문할 때 쓴 휴대폰 번호를 입력해 주세요.' : null;
      showError(err, problem);
      if (problem) return;
      busy(send, true, '보내는 중…');
      api({ action: 'requestCancel', number: o.number, phone: phone, refundBank: bank, refundAccount: account.replace(/\s/g, ''), refundHolder: holder })
        .then(function (res) {
          busy(send, false);
          if (!res.ok) { showError(err, res.message); return; }
          state.lookupPhone = phone;
          renderResult(res.order, '취소 요청을 보냈습니다.');
        });
    });
  }

  function askCancel(o) {
    var dlg = $('confirm-dialog');
    var text = $('confirm-text');
    var old = dlg.querySelector('.po-field');
    if (old) old.remove();
    var pf = phoneField('c-phone');
    if (pf) text.after(pf);
    bindPhone('c-phone');
    dlg.returnValue = '';
    dlg.showModal();
    dlg.addEventListener('close', function onClose() {
      dlg.removeEventListener('close', onClose);
      if (dlg.returnValue !== 'yes') return;
      var phone = readPhone('c-phone');
      if (!phoneOk(phone)) { toast('휴대폰 번호를 확인해 주세요'); return; }
      api({ action: 'cancel', number: o.number, phone: phone }).then(function (res) {
        if (!res.ok) { toast(res.message); return; }
        state.remaining = res.remaining; renderStock();
        renderResult(res.order, '주문을 취소했습니다.');
      });
    });
  }

  if (TEST) {
    var banner = el('div', { class: 'po-test', id: 'test-banner', role: 'note', text: '테스트 모드 · 실제 주문이 아닙니다. 시트의 ‘테스트_주문’ 탭에만 기록되고 12월 17일(목) 21시까지만 쓸 수 있습니다.' });
    document.body.insertBefore(banner, document.body.firstChild);
    document.title = '[테스트] ' + document.title;
  }
  renderStock();
  refreshInfo();
  scheduleEdge();
  // 화면이 꺼져 있거나 다른 탭에 있다가 돌아오면: 그사이 열림·마감 시각이 지났으면 바로 반영하고,
  // 확인한 지 120초가 넘었으면 다시 묻는다.
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) return;
    renderStock();
    scheduleEdge();
    if (Date.now() - checkedAt >= POLL) refreshInfo();
  });
})();
