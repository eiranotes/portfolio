/*
 * 선주문 페이지 설정. 숫자·날짜·계좌는 preorder/apps-script/Code.gs의 CONFIG와 같아야 한다
 * (preorder/tools/test.mjs가 대조한다). api는 Apps Script 웹 앱 배포 주소(…/exec).
 * orderApi는 주문 접수만 받는 Cloudflare Worker(preorder/worker). IP를 확인해 Apps Script로 넘긴다.
 */
window.PREORDER_CONFIG = {
  api: 'https://script.google.com/macros/s/AKfycbyhxyJBI2_aBQI0t9oiGehKK8-6gbSbN7OBkI_dzki6939vw2E8eYDzcfN6AHALxLk1/exec',
  orderApi: 'https://adelie-preorder.yomiai-8e5.workers.dev',
  product: '스테인드글라스 키스컷 V3 세트',
  price: 35500,
  cap: 600,
  maxPerPerson: 3,
  opensAt: '2026-12-17T21:00:00+09:00',
  closesAt: '2026-12-20T21:00:00+09:00',
  cancelUntil: '2026-12-23T00:00:00+09:00',
  pickupDates: [
    { value: '2026-12-24', label: '12월 24일 (목)' },
    { value: '2026-12-25', label: '12월 25일 (금)' },
    { value: '2026-12-26', label: '12월 26일 (토)' },
    { value: '2026-12-27', label: '12월 27일 (일)' }
  ],
  bank: { name: '토스뱅크', holder: '이유미', account: '1000-1578-2888' },
  booth: '코엑스 C홀 F-34',
  contact: { kakao: 'https://open.kakao.com/o/sC38OMbd' }
};
