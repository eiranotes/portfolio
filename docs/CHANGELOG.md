# CHANGELOG

## 2026-12-21 · 크리에이터즈 서커스 일본어판

- 일본어 표제를 「手帳に貼るステンドグラス」로 바꾸고 호박밭과 노을 원화, 스티커와 키링 사진을 웹과 PDF에 반영했다.

## 2026-12-19 · 크리에이터즈 서커스

- 원화 다섯 점 중 책방 스티커 시트를 눈 내리는 산골 마을 풍경으로 교체했다.

- 크리에이터즈 서커스 전용 한·일 포트폴리오와 PDF를 추가했다. 행사 사진에는 도쿄 디자인페스타 vol.64 부스만 실었다.

## 2026-12-19 · 선주문 V3 실물 사진

- 선주문 페이지의 대표 사진을 ‘모든 계절의 황혼’으로 바꾸고 여름·겨울·봄·가을 테이프 실물 사진을 차례로 담았다.

## 2026-12-18 · 입금 후 수령일 변경

- ‘주문 조회 · 수정’에서 입금 후에도 12월 22일(화)까지 ‘수령일 바꾸기’를 이용할 수 있다. 개수는 입금 전 12월 20일(일) 21시 전까지만 변경할 수 있다.

## 2026-12-17 · 선주문 입금자명 안내

- 주문 전 안내, 접수 완료창, 입금대기 조회에서 주문번호_이름 또는 이름으로 입금할 수 있다고 안내한다. 이름만 쓸 때는 주문번호를 기억하고 주문자와 예금주 이름이 같은 계좌를 사용하도록 적었다.

## 2026-12-16 · 선주문 몰림 대응

- 주문이 몰려 서버가 바쁘다고 하면 Worker가 최대 1분 동안 알아서 다시 보냄(손님은 기다리기만). 5초가 넘으면 버튼에 "주문이 몰려 차례대로 접수 중… 창을 닫지 마세요".
- 남은 수량 확인도 Worker를 거치며 10초 캐시, 페이지 확인 주기 60초 → 120초.
- 부하 테스트(Worker 경유, 테스트 모드): 주문 30건+확인 60건 30건 모두 접수(전: 약 22건, 나머지 busy·구글 동시 실행 오류), 주문 80건+확인 150건 80건 모두 접수(가장 늦은 응답 약 62초), 번호 중복 0.

## 2026-12-16 · 선주문 입금 계좌 기록

- 입금내역(엑셀·CSV)의 보낸 은행·계좌를 입금내역 탭 `은행`·`계좌번호`와, 매칭된 주문의 `입금은행`·`입금계좌`에 쌓음(확인용, 손님 화면에는 안 보임).
- 관리 도구가 .xlsx와 EUC-KR CSV를 읽음. 맨 위 제목 줄이 있는 TSV를 CSV로 잘못 읽던 문제 수정.
- `orders`에 취소 요청 건의 환불 계좌 ↔ 입금 계좌 대조 표시.

## 2026-12-16 · 선주문 IP당 주문 제한

- 주문 접수를 Cloudflare Worker(`adelie-preorder`) 경유로 바꿈. 같은 인터넷 연결(IP, IPv6는 /64)에서 1시간에 5건까지만 접수하고, 넘으면 "같은 인터넷 연결에서는 1시간에 5건까지만 주문을 받습니다" 안내.
- Apps Script 주소로 직접 보내는 주문은 거절(Worker 비밀 키 확인). 조회·수정·취소·남은 수량은 그대로 Apps Script로 바로 감.

## 2026-12-16 · 선주문 보안 보강, 수령완료, 600세트

- 선주문 한도를 400세트에서 600세트로 올림(재고 700개). 매진 문구도 한도 숫자를 CONFIG에서 가져옴.
- 주문번호만으로 조회하면 전화번호 일부(010-****-5678)와 환불 계좌를 보이지 않음. 이름·전화번호로 조회하거나 본인 확인을 거친 화면에는 그대로 보임.
- 틀린 시도 제한: 조회는 이름별, 수정·취소·취소 요청은 주문별로 30분 안에 8번 틀리면 30분 동안 막음.
- 새 상태 `수령완료`와 시트 `수령시각` 열. 관리 도구 `pickup`은 전화번호 전체가 맞는 입금완료 주문만 수령완료로 바꾸고, 이미 받아 간 주문은 거절. 수령완료 주문은 취소·취소 요청·수정 불가, 조회 화면에 수령완료 배지와 수령 시각.
- 입금 전 상태 표시를 "주문완료 · 입금대기"에서 "접수완료 · 입금대기"로 바꿈(입금 확인 후 주문 확정 안내와 맞춤).

## 2026-12-16 · 선주문 머리 안내 문구와 현장 수령 확인

- 머리 안내를 사용자 문구 다섯 줄 목록으로 교체: 서울 일러스트레이션페어 V.22 현장 수령 선주문(행사명 아델리 블루), 수령 요청 일자에 현장 수령, 수령 시 주문번호와 성함·전화번호 확인, 접수 시 주문번호·입금 계좌 안내, 주문 당일 입금 원칙·입금 확인 후 주문 확정.
- 현장 수령 확인을 "주문번호나 이름·전화번호"에서 "주문번호와 성함, 전화번호"로 통일(안내 7번, 입금완료 조회 결과 문구).

## 2026-12-15 · 선주문 페이지 V3 세트 소개

- 머리와 주문 탭 사이에 스테인드글라스 키스컷 V3 소개 추가: 짧은 설명, 실물 사진 5장(큰 사진 1 + 작은 사진 4), 도안 배너(모든 계절의 황혼 → 겨울 → 가을 → 여름 → 봄, 스크롤바 없이 가로 넘김, 마우스 휠 대응), 세트 구성(테이프 5종 각 1개, PET·오로라 자개 은박, 40mm × 5m)과 세트 가격 35,500원.
- 사진을 누르면 크게 보기(이전·다음 버튼, 키보드 ←/→, 밀어서 넘기기, Esc·바깥 눌러 닫기).
- 같은 날 수정: 소개 설명을 사용자 문구(스테인드글라스 컨셉·아르누보 양식·은박·자개박 가공)로 교체.
- 같은 날 수정: 도안 배너를 실물 사진 위로 올리고 맨 앞에 V3 전체 도안 한 장을 추가, 소개 설명을 사진 폭(720px)까지 넓힘. 시작 전 안내에서 "열리기 전에도 아래에서 안내를 미리 볼 수 있습니다." 삭제, 남은 문구 가운데 정렬.
- 2026-12-16 수정: 실물 사진 확대 보기에서 아래 설명·순번을 없애 사진만 보이게 함(도안 배너는 제목·순번 유지). 소개 설명의 "은박·자개박 가공"을 "오로라 자개 은박 가공"으로 변경.

## 2026-12-15 · 선주문 기간 변경과 정각 열림

- 주문 기간을 12월 17일(목) 21시 ~ 12월 20일(일) 21시(KST)로 변경. 기간 칸·안내 3번·시작 전 문구·서버 거절 문구를 함께 맞추고, 테스트 모드는 주문이 열리는 12/17 21시에 끝남. 서버(Apps Script)는 새 버전 배포가 필요.
- 시작 전부터 열어 둔 페이지가 60초 확인 주기를 기다리느라 최대 1분 늦게 열리던 문제: 기기 시계로 정각에 바로 열고(마감도 정각에 바로 닫고) 5~20초 안에 서버로 다시 확인. 다른 화면에 있다가 돌아오면 바로 반영.
- 안내 8번: 서울일러스트레이션페어 V.22 입장권은 따로 필요, 관람 10:00–18:00(입장 마감 17:00).
- 화면에서 수량(400세트)·남은 수량 표시를 숨김(한도·매진 처리는 그대로).

## 2026-12-14 · 키스컷 V3 세트 선주문 페이지

- `/preorder/`: 서일페 V.22 현장 수령용 선주문 양식(이름·휴대폰·개수 1–3세트·수령일 12.24–12.27). 접수하면 주문번호(`001_이름`)와 입금액·토스뱅크 계좌·입금자명 팝업.
- 주문 조회(주문번호 또는 이름+전화번호), 입금 전 개수·수령일 변경과 취소, 남은 수량 표시. 검색 노출 안 함.
- 주문은 소유자 구글 시트(Apps Script)에 쌓이고, 입금내역을 넣으면 입금완료로 자동 매칭.
- 개별 문의 창구를 아델리드로우 오픈카톡(https://open.kakao.com/o/sC38OMbd)으로 통일, 안내·오류 문구를 합니다체로 변경.
- `?test=1` 테스트 모드(12/17까지, 시트 테스트 탭에만 기록).
- 주문 당일 입금 원칙, 수령 장소 코엑스 C홀 F-34 부스. 행사에 못 오면 취소 안내. 입금 후에는 '취소 요청'으로 환불받을 계좌를 남김. 취소·취소 요청은 12월 22일(화)까지, 그 뒤는 오픈카톡.
- 시트 `변경기록` 열: 주문 행은 그대로 두고 접수·수정·입금·취소·시트 직접 수정을 한 항목 한 줄로 기록(참고용). 모든 칸 줄바꿈·위쪽 정렬, 열 너비 고정.

## 2026-11-15 · 행사 이력 연도별 표

- 약력을 연도별 표(기간·행사·장소·부스) 하나로 바꾸고 모든 행사를 펼친 상태로 표시. 브랜드·협업 활동은 별도 펼침.
- 행사 추가: 디자인페스타 vol.64, 부산일러스트레이션페어 V.7, 인천 일러스트코리아, 서울 일러스트코리아(aT, 9월), K-일러스트레이션페어 서울 2025·2026. 서울일러스트레이션페어 V.22는 "참가 예정".
- KO 페이지 행사명은 공식 한국어 명칭, EN/JA는 남아 있던 한국어 행사명·장소를 번역. 섹션 소개에 일본 추가.

## 2026-10-21 · Brand name and structured data

- Brand name is now **Adeliedraw** (one word) in every language: visible copy, titles, meta, OG/Twitter and JSON-LD. The Japanese katakana name アデリードロー is removed; the Korean display name 아델리드로우 stays, with Latin spellings changed to Adeliedraw. Earlier changelog entries keep their historical spelling.
- Organization JSON-LD uses one shared `@id` (`https://adeliedraw.com/#organization`) across KO/JA/EN, `alternateName` ["Adelie Draw", "아델리드로우"], the existing logo, page URL, email, founding date, stores and site variants. Each page adds a WebSite block with `inLanguage` and the shared publisher id.
- Locale store CTAs stay on the matching market (KO shop. / JA jp. / EN en.); the sales-channel list still shows all three official stores.
- `sitemap.xml` gains xhtml hreflang alternates; `robots.txt` explicitly allows GPTBot, OAI-SearchBot, ClaudeBot and PerplexityBot; `public/llms.txt` added with the three language pages and stores.

Deploy color-corrected portfolio with 4 independent product disclosures, V1/V2 collections and productized postcard artwork.


## 2026-09-14 · 연락처와 상세 약력

- 협업 문의에 adeliedraw@gmail.com 및 트위터/X 링크 추가.
- 약력의 행사 날짜·장소·부스 정보 상세화, 이전 행사·브랜드 활동 펼침 추가.
- 젤리크루 판매 이력 및 2023 콜라보 마켓 공지 등 활동 7건 반영.


## 키스컷 첫 화면 1안

- 키스컷 6종을 첫 화면에 배치하고 모바일 가로 넘김·확대 제공.
- V1/V2 실물 컬렉션을 바로 아래로 이동.
- 공유 미리보기 이미지를 키스컷 실물로 변경.


## 2026-09-14 · 키스컷 조각 창

- 첫 화면을 스테인드글라스 키스컷 조각 130개로 만든 두 장의 창(첫 번째 버전 V1 · 두 번째 버전 V2)으로 교체.
- 테이프 이름을 호버/선택하면 해당 조각만 강조, 조각 확대 보기와 조각 이름 표시 추가.
- https://app.adeliedraw.com/portfolio/ 에 배포(eeb3d88).


## 2026-09-14 · 대표작 소개 구조와 색 보정

- 헤더 아래에 스테인드글라스 키스컷 대표작 설명과 사양, 대표 조각 6개 추가.
- 조각 색상을 원본 CMYK 프로파일 기준으로 다시 변환해 과채도 수정.
- 낮의 창(V1 6종)·밤의 창(V2 5종)을 테이프별 3조각과 제목·설명으로 소개하는 구조로 변경. 전체 130조각 나열 제거.
- https://app.adeliedraw.com/portfolio/ 에 배포(f4ce278).


## 2026-09-14 · 브랜드 우선 구조와 금박·은박 선

- 최상단에 아델리드로우 브랜드 소개(문장·About·원화)를 두고 대표작 소개를 그 아래로 이동, 메뉴에 "대표작" 추가.
- 키스컷 조각의 선을 검정 대신 실제 제품처럼 금박(과일·트로피컬·보태니컬·V2)과 은박(바다·연꽃·제비와 아이리스)으로 표현.
- https://app.adeliedraw.com/portfolio/ 에 배포(9d2ed77).

## 2026-10-07 · Shared Adelie web design

- Shared brand bar (Info current; Shop follows locale: shop./jp./en.), shared footer with penguin cameo, woodfree paper background, `--ad-*` tokens with legacy aliases.
- LINE Seed has only 400/700: every 500 request became 400. Eyebrows are 12px bold indigo; heading tracking follows the shared display token; content width follows the shared content width and gutter.
- Signature section "빛이 스며드는 창": a day/night switch (KO/JA/EN labels) turns the section into the V2 night pane with backlit pieces, and a light band runs across the foil lines under the pointer (or once as the section comes into view on touch screens). Reduced motion keeps the switch but drops the light band.

## 2026-10-14 · Official store links

- Sales channels and the buyer section list the official stores first (KO page: shop. / en. / jp.; JA page: jp. first; EN page: en. first) with the Adelie Draw icon; JSON-LD `sameAs` includes the three stores.
- Kiss-cut collection (V1/V2) and each of the four product categories link to the matching filter on the locale's store (memo → paper, stickers → sticker, kiss-cut → kisscut, postcards & small goods → all).
- Gallery links no longer repeat their name three times for screen readers: the hidden `sr-only` span is gone and the link label says what it does ("… 크게 보기" / "拡大表示" / "Enlarge"), like the kiss-cut pieces.
