# PROJECT_STATUS

Live: https://info.adeliedraw.com/ (이전 주소 app.adeliedraw.com/portfolio/)

Deployment commit fc05660; GitHub Actions run 34828649151 succeeded. HTTPS 200; CSS, JS, hero, V1 and V2 SHA256 match local public files. In-app browser verified latest content and memo accordion opening. Search indexing remains disabled for review.


## 2026-09-14 · 연락처와 상세 약력

현재 문의 메일은 사용자 지정 adeliedraw@gmail.com으로 확정. 트위터/X @Adeliedraw 링크 추가. 행사 9건의 정확한 날짜·장소·확보된 부스와 활동 7건을 최근/펼침 구조로 반영. 젤리크루 2022 판매 및 2023 콜라보 마켓 공지 추가 조사. 키스컷 상단은 docs/KISSCUT_HERO_IDEAS.md에 3안 제시, 구현은 아직 하지 않음. 이미지 공개 파일은 기존 배포와 동일하게 유지. 일부 프로파일 처리의 재빌드 차이를 피하도록 --html-only 옵션 추가. 검증: 정적 검사, JS 문법, 390/1440 가로 넘침0, 약력 펼침/문의 링크. X 원문은 직접 확인하지 못했고 공개 마켓 공지 인덱스로 대조. 상세 근거는 sources/biography-research-2026-09-14.md.


## 키스컷 첫 화면 1안

1안 구현: 첫 화면에 V1/V2 각 3개씩 총 6종 도안 이미지. 데스크톱 6열, 태블릿/모바일 수동 가로 스크롤과 확대 보기. 두 실물 컬렉션은 바로 다음 섹션으로 이동, 원화 섹션으로 이어짐. 기존 색상관리 이미지 재사용. 링크 공유 이미지도 V2 실물로 변경. 검증: 320/390/768/1440 가로 넘침 0, 모바일 수동 가로 넘김, 마지막 이미지 확대, Escape 닫기/포커스 복귀, 고유 앵커/컬렉션 중복 없음, 정적 검사 및 JS 문법 통과.


## 2026-09-14 · 키스컷 조각 창

첫 화면을 키스컷 조각 130개(V1 6종 83개, V2 5종 47개)로 만든 두 장의 창으로 교체. 조각 파생본 public/assets/kisscut/ 130개(2.5 MiB) 추가, 미참조 hero 파일 2개 제거, 기존 참조 이미지는 파일명 픽셀 지문이 같아 그대로 유지. check_site.py는 하위 폴더 자산과 조각 개수까지 검사. 배포 검증은 아래 이어서 기록.

배포 완료: https://app.adeliedraw.com/portfolio/ · 커밋 eeb3d88 · Actions 34838053016 성공. 공개 HTML/CSS/JS SHA256 로컬 일치, 조각 이미지 표본 6개와 OG 이미지 원격/로컬 일치. Chrome으로 공개 페이지 1440/390 렌더링: 조각 130개 참조, 실패 요청 0, 콘솔 오류 0, 가로 넘침 0. 캡처 site/qa/deployed-glass-desktop.png / -mobile.png.


## 2026-09-14 · 대표작 소개 구조와 색 보정

사용자 피드백 3건 반영. (1) 헤더 바로 아래에 대표작으로서 스테인드글라스 키스컷을 설명하는 인트로(무엇인지, PET·오로라 박·폭 40/30mm·길이 5m — 브랜드 제품 안내 이미지 문구 기준, V1 6종/V2 5종)와 대표 조각 6개 클러스터. (2) 조각 색상: 원본 PSD가 CMYK(V1은 Japan Color 2001 Coated 내장, V2는 프로파일 미내장)라 파이프라인의 단순 -colorspace sRGB 변환이 과채도였음. ImageMagick으로 CMYK 원시 채널만 평탄화하고 Pillow ImageCms로 ICC→sRGB relative colorimetric 변환. V2는 V1과 같은 Japan Color 2001 Coated를 가정하고 sources/kisscut-stickers.json에 테이프별 inputProfile로 기록. Pillow 단독 PSD 읽기는 AD-KC-0018에서 채널이 깨져 사용하지 않음. (3) 130개 전체 나열 대신 테이프마다 3조각씩 큐레이션(V1 18, V2 15, 인트로 6 = 공개 파생본 33개 0.97 MiB), "낮의 창/밤의 창" 리드와 테이프별 제목·묘사 캡션으로 작품 소개 구조. 범례 스포트라이트/상태 문구 JS는 제거.

검증: 320~1440 가로 넘침 0·잘림 0, 콘솔 0, 키보드 확대/닫기/포커스 복귀, 참조 자산 119개 존재, 중복 ID/깨진 앵커 0, node --check. 캡처 site/qa/signature-*.png. 캡션은 묘사형이며 공식 작품 설명이 아님.

배포 완료: https://app.adeliedraw.com/portfolio/ · 커밋 f4ce278 · Actions 34842151918 성공. 공개 HTML/CSS/JS 및 조각 33개 전부 SHA256 로컬 일치. Chrome 공개 페이지 1440/390: 작품 11개, 실패 요청 0, 콘솔 오류 0, 가로 넘침 0. 캡처 site/qa/deployed-signature-*.png.


## 2026-09-14 · 브랜드 우선 구조와 금박·은박 선

사용자 피드백 2건 반영. (1) 최상단은 브랜드 소개(공개 프로필 문장 "마음에 담긴 장면을 가장 아름다운 모습으로", K-Illustration Fair 참가자 소개 기반 About 문단, 펭귄 카페 원화 히어로)이고, 대표작(스테인드글라스 키스컷) 인트로는 그 아래 #signature로 이동. 메뉴에 "대표작" 추가. (2) 조각의 검은 선은 실제 제품에서 박 플레이트(PSD "gold foil"/"silver foil" 레이어)이므로, 평탄화 합성 대신 white print → color print(ICC 변환) → foil(금/은 메탈릭 그라디언트) 순으로 직접 합성. 과일·트로피컬·보태니컬·V2 5종은 금박, 바다·연꽃·제비와 아이리스는 은박(레이어 라벨 기준). ImageMagick이 이 PSD들의 레이어 알파를 반전해 보고하는 점을 확인해 커버리지=1-알파로 처리. 은박은 밝은 배경에서 읽히도록 중간 톤(212,218,226→122,133,148) 사용.

검증: 320~1440 넘침 0·잘림 0, 콘솔 0, 키보드 확대/닫기/포커스 복귀, 참조 자산 121개 존재, h1 1개, 중복 ID/깨진 앵커 0. 캡처 site/qa/brand-first-*.png. extract_kisscut.py 부분 재실행 시 기록 병합 버그 수정.

배포 완료: https://app.adeliedraw.com/portfolio/ · 커밋 9d2ed77 · Actions 34843569123 성공. 공개 HTML/CSS/JS, 조각 33개, 브랜드 히어로 이미지 원격 SHA256 일치. 공개 페이지 1440/390: 첫 섹션 #top(브랜드), 작품 11개, 실패 요청 0, 콘솔 오류 0, 넘침 0. 캡처 site/qa/deployed-brand-first-*.png.


## 2026-11-15 · 행사 이력 연도별 표

약력의 "최근 6건 + 접힌 이전 행사"를 연도별 표 하나(기간·행사·장소·부스)로 교체, 행사 15건과 참가 예정 1건(서일페 V.22, 12.24–27) 전부 노출. 유형 배지는 사용자 지시로 제외. 한국어 페이지 행사명은 주최측 공식 한국어 명칭(K-일러스트레이션페어, 인천/서울 일러스트코리아, 무유무유 팝업)으로 표기. 신규 6건: 디자인페스타 vol.64, 부산일러스트레이션페어 V.7(부스는 브랜드 공지 보존본만), 인천 일러스트코리아, 9월 서울 일러스트코리아 in aT, K-IF 서울 2025·2026. 브랜드·협업 활동은 별도 펼침으로 분리. EN/JA의 한글 행사명·장소를 번역. 섹션 소개에 일본 추가. 검증: check_site.py, node --check, 1440/900/390 가로 넘침 0.  근거는 BIOGRAPHY_SOURCES.md 하단.


## 2026-12-14 · 서일페 V.22 키스컷 V3 세트 선주문 페이지

`public/preorder/`(info.adeliedraw.com/preorder/, noindex)와 구글 시트용 Apps Script 백엔드(`preorder/apps-script/Code.gs`)를 만들었다. 주문번호 `001_이름` 발급, 1인(전화번호) 1건·최대 3세트, 선착순 400세트, 기간 12.18 00:00–12.20 24:00 KST, 수령일 12.24–12.27, 접수 후 입금액·토스뱅크 계좌·입금자명 팝업, 주문번호 또는 이름+전화번호 조회, 입금 전 수정·취소, 입금내역 자동 매칭(입금대기 → 입금완료). 검증: 백엔드 테스트 17개(메모리 시트), 모의 서버로 Ego Lite에서 1280/390 주문·조회·수정·취소·시작 전·마감·매진 화면 확인, check_site.py. 설치·운영은 `preorder/README.md`.

같은 날 추가: 주문 당일 입금 원칙, 수령 F-34 부스, 행사에 못 오면 취소 안내, 입금 후 '취소 요청'(환불 은행·계좌·예금주) 상태 `취소요청`, 취소·취소 요청은 12.22(화) 24시까지·그 뒤 DM·메일. adeliedraw 계정에 시트와 독립 실행형 Apps Script를 설치하고 웹 앱 v1 배포(여러 계정 로그인 때문에 시트에 붙인 스크립트를 만들 수 없어 `SHEET_ID` 방식). 실제 시트에서 `selfTest` ALL PASS, 운영 주소 info/주문(시작 전 거절)/조회/관리 키 거절 확인, 브라우저에서 교차 출처 호출 확인. 테스트 20개. 같은 날 사용자 지시로 공개 배포. 주문 시작 전 소유자 확인용 `?test=1` 테스트 모드(테스트_주문·테스트_입금내역 탭, 12/18 0시부터 서버가 거절)를 웹 앱 v2로 배포.

같은 날 후속: 문의 창구를 오픈카톡으로 통일하고 문구를 합니다체로(v3). 시트 맨 끝에 참고용 `변경기록` 열을 추가해 접수·수정·입금·취소·시트 직접 수정을 행을 늘리지 않고 한 항목 한 줄로 남기고, 모든 칸 줄바꿈·위쪽 정렬·열 너비를 맞춤(v5, `adminSetup`으로 기존 탭에 적용). 실제 시트 selfTest ALL PASS, 테스트 23개.
