# TASKS

- [x] Unify brand spelling to Adeliedraw across KO/JA/EN copy, metadata and JSON-LD
- [x] Add shared Organization @id + per-page WebSite JSON-LD
- [x] Locale store CTAs, sitemap hreflang alternates, AI-crawler robots rules and llms.txt
- [x] Reviewed and published (2026-10-21)

- [x] Validate static assets and content
- [x] Configure independent Pages workflow
- [x] Verify public deployment: HTTPS 200, five file hashes match, browser accordion opens


## 2026-09-14 · 연락처와 상세 약력

- [x] 사용자 지정 이메일 및 트위터 링크 반영
- [x] 약력 추가 조사 및 최근/상세 연혁 구성
- [x] 반응형·펼침·연락처 검증
- [x] 키스컷 상단 강조 3안 제안 문서 작성
- [x] 키스컷 상단 시안 방향 결정 및 구현: 1안


## 키스컷 첫 화면 1안

- [x] 사용자 선택 1안 키스컷 첫 화면 구현
- [x] V1/V2 각 3종·확대·실물 앵커 연결
- [x] 컬렉션 실물 구간을 첫 화면 바로 아래로 이동
- [x] 모바일 V1/V2 고아 개행 수정


## 2026-09-14 · 키스컷 조각 창

- [x] V1 6종 + V2 5종 PSD 칼선 기준 조각 분리(130개) 및 출처 기록 sources/kisscut-stickers.json
- [x] 첫 번째 버전 / 두 번째 버전 두 장의 창으로 상단 구성, 테이프 범례 스포트라이트, 조각 확대
- [x] 320~1440 반응형·키보드·콘솔·정적 검사
- [ ] 사용자 디자인 검토(창 배경색, 조각 크기, 문구)
- [x] 도메인 배포(eeb3d88) 및 check_site.py 자산 검사 확장


## 2026-09-14 · 대표작 소개 구조와 색 보정

- [x] 헤더 아래 대표작 인트로(정의·사양·구성) 및 대표 조각 클러스터
- [x] 조각 색상 ICC 기반 CMYK→sRGB 변환, V2 프로파일 가정 기록
- [x] 테이프별 3조각 큐레이션과 낮의 창/밤의 창 작품 소개 구조
- [x] 반응형·확대·정적 검사
- [ ] 사용자 검토: 캡션 문구, V2 프로파일 가정(원본 작업 프로파일 확인 시 교체)


## 2026-09-14 · 브랜드 우선 구조와 금박·은박 선

- [x] 브랜드 소개 히어로를 최상단으로, 대표작 인트로를 두 번째 섹션으로
- [x] 박 레이어를 금/은 메탈릭으로 합성하는 레이어 기반 렌더링
- [x] 반응형·확대·정적 검사
- [ ] 사용자 검토: 브랜드 문장은 현재 X 프로필과 대조 필요(팩트시트 3항), 금/은 톤


## 2026-11-15 · 행사 이력 연도별 표

- [x] 최근 행사 조사(인천·부산·디자페스 등) 및 공식 근거 대조
- [x] 약력을 연도별 표로 개편, KR/EN/JA 반영
- [x] 사용자 검토 반영(유형 배지 제거, KR 공식 명칭, 서일페 V.22 참가 예정) 후 커밋·배포
- [ ] 부산 V.7 J-01 공식 근거 확보 시 확정, 마곡 부스번호 보강
- [ ] 12/27 서일페 V.22 종료 후 "참가 예정" 표시 제거, 부스번호 추가


## 2026-12-14 · 선주문 페이지

- [x] 주문 양식·주문번호·입금 안내 팝업·조회/수정/취소 화면
- [x] Apps Script 백엔드(400세트 한도, 기간, 전화번호당 1건, 입금 매칭)와 테스트
- [x] adeliedraw 계정에 시트·웹 앱 설치, `SHEET_ID`·`ADMIN_KEY` 설정, 실제 시트 selfTest
- [x] `public/preorder/config.js`에 웹 앱 주소
- [x] 당일 입금 원칙·F-34 부스·취소 요청(환불 계좌)·12.22(화) 마감 문구와 기능
- [x] main 푸시로 공개 배포, 테스트 모드(?test=1)
- [x] 시트 `변경기록` 열(한 항목 한 줄)과 열 너비·줄바꿈
- [ ] 12/18 전에 시트의 테스트 탭 정리
- [ ] 12.22 이후 취소요청 건 환불 후 `취소`로 변경
- [ ] 12.18부터 매일 저녁 입금내역 매칭
