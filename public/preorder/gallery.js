/* 선주문 페이지의 제품 사진: 도안 배너 가로 넘김(마우스 휠 포함)과 사진 확대 보기. 주문 동작(preorder.js)과 무관하다. */
(function () {
  'use strict';
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- 도안 배너: 세로 휠을 가로 이동으로 ----------
  var track = document.querySelector('.po-reel__track');
  var reel = track && track.parentNode;
  function edges() {
    var max = track.scrollWidth - track.clientWidth;
    reel.classList.toggle('is-start', track.scrollLeft <= 1);
    reel.classList.toggle('is-end', track.scrollLeft >= max - 1);
  }
  if (track) {
    var target = null, raf = 0;
    var step = function () {
      var cur = track.scrollLeft, diff = target - cur;
      if (Math.abs(diff) < 1) { track.scrollLeft = target; target = null; raf = 0; return; }
      // 브라우저가 scrollLeft를 정수로 반올림해도 멈추지 않게 최소 1px씩 움직인다.
      track.scrollLeft = cur + (diff > 0 ? 1 : -1) * Math.max(1, Math.abs(diff) * 0.22);
      raf = requestAnimationFrame(step);
    };
    track.addEventListener('wheel', function (e) {
      if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return; // 트랙패드 가로 스와이프·확대는 그대로
      var max = track.scrollWidth - track.clientWidth;
      if (max <= 0) return;
      var d = e.deltaY * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? track.clientWidth : 1);
      var from = target === null ? track.scrollLeft : target;
      // 멈춘 채로 양 끝에 있으면 휠을 페이지 스크롤로 돌려준다. 끝으로 움직이는 중에 들어온 휠은 배너가 먹는다.
      if (target === null && ((d < 0 && from <= 0) || (d > 0 && from >= max - 1))) return;
      e.preventDefault();
      target = Math.max(0, Math.min(max, from + d));
      if (reduce) { track.scrollLeft = target; target = null; return; }
      if (!raf) raf = requestAnimationFrame(step);
    }, { passive: false });
    // 손가락·키보드 등 다른 방법으로 움직이면 휠 목표를 버린다.
    track.addEventListener('pointerdown', function () { target = null; if (raf) { cancelAnimationFrame(raf); raf = 0; } });
    track.addEventListener('scroll', edges, { passive: true });
    window.addEventListener('resize', edges);
    edges();
  }

  // ---------- 확대 보기 ----------
  var viewer = document.getElementById('photo-viewer');
  if (!viewer || typeof viewer.showModal !== 'function') return; // 지원하지 않는 브라우저는 확대 없이 사진만 보인다.
  var img = document.getElementById('viewer-img');
  var caption = document.getElementById('viewer-caption');
  var group = [], index = 0, opener = null;

  function show(i) {
    index = (i + group.length) % group.length;
    var btn = group[index], thumb = btn.querySelector('img');
    img.src = btn.getAttribute('data-full');
    img.alt = thumb.alt;
    // 도안 배너는 제목과 순번을 보여 주고, 실물 사진은 설명 없이 사진만 보여 준다.
    var label = btn.parentNode.querySelector('p b');
    caption.textContent = label ? label.textContent + '  ' + (index + 1) + ' / ' + group.length : '';
    caption.hidden = !label;
    viewer.classList.toggle('is-single', group.length < 2);
  }
  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-full]');
    if (!btn) return;
    group = Array.prototype.slice.call(btn.closest('[data-gallery]').querySelectorAll('[data-full]'));
    opener = btn;
    show(group.indexOf(btn));
    viewer.showModal();
  });
  document.getElementById('viewer-close').addEventListener('click', function () { viewer.close(); });
  document.getElementById('viewer-prev').addEventListener('click', function () { show(index - 1); });
  document.getElementById('viewer-next').addEventListener('click', function () { show(index + 1); });
  // 사진 바깥(어두운 바탕)을 누르면 닫는다.
  viewer.addEventListener('click', function (e) { if (e.target === viewer || e.target.classList.contains('po-viewer__figure')) viewer.close(); });
  viewer.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowLeft') { e.preventDefault(); show(index - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); show(index + 1); }
  });
  var touchX = null;
  viewer.addEventListener('touchstart', function (e) { touchX = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  viewer.addEventListener('touchend', function (e) {
    if (touchX === null) return;
    var dx = e.changedTouches[0].clientX - touchX;
    touchX = null;
    if (Math.abs(dx) > 50) show(index + (dx < 0 ? 1 : -1));
  });
  viewer.addEventListener('close', function () {
    img.removeAttribute('src');
    if (opener) opener.focus({ preventScroll: true });
  });
})();
