# Step 2 · 잠실행 교통편·막차

AGENTS.md, docs/PRD.md, docs/ARCHITECTURE.md, docs/ADR.md 및 docs/성수-잠실-야간동선-조사.md를 먼저 읽는다.

2호선 뚝섬→잠실에 대해 같은 열차의 출발·도착 행을 대조한다. 토요일 운행일, 자정 이후 날짜, 반대 방향·중간 종착·시간표 적용일 불명을 테스트한다. 공식 자료의 유효기간과 예정 시각을 보존하는 데이터 어댑터와 교통 구간 로딩 경로를 담당한다.

## 검증

실패 테스트를 먼저 실행하고 확인된 공식 자료와 미확인 값을 구별하여 구현한다. 관련 Vitest를 전후로 실행하고 npm run lint, npm run typecheck로 검증한다. UI 변경은 프로젝트 UI 지침과 브라우저 검증을 따른다. .claude/commands/review.md에 따라 프로젝트 루트의 Claude Code claude-opus-5-5에 직접 검수와 테스트를 의뢰하고 명령·결과와 미검증 항목을 이 파일에 기록한다. 공유 작업 트리의 기존 변경을 보존하고 다른 모듈의 파일과 충돌하면 작업 범위를 조정한다.

## 구현 및 검증 기록 · 2026-11-28

- Worker 조회 경로는 `GET /api/transit/ttukseom-jamsil?serviceDate=2026-11-28`이다. serviceDate는 서울 운행일이며 생략하거나 잘못된 날짜를 보내면 400을 반환한다.
- `src/services/jamsil-last-train.ts`는 요청일에 적용되는 토요일 전체 시간표의 2호선 내선 뚝섬 출발과 잠실 도착을 열차번호·종착역으로 대조한다. 마지막 직통편의 예정 출발·도착은 초 단위 KST로 보존한다. 자료가 불완전하면 `unverified`와 `trip: null`을 반환한다.
- 서울교통공사 OA-22522는 SAT/END 구분, IN/OUT 방향, 영업일 기준 24·25시 표기를 명시한다. 내려받기 목록의 2025-09-30 파일과 메타정보 수정일에서 방문일 유효기간을 확인할 수 없어 운영 사본의 적용일과 시각을 미확인으로 두었다. 테스트 시각은 합성 예시다. [공식 자료](https://data.seoul.go.kr/dataList/OA-22522/L/1/datasetView.do)
- 구현 전 `npm test -- src/services/jamsil-last-train.test.ts`가 모듈 부재로 실패했다. 구현 및 검수 보완 후 `npm test -- jamsil-last-train jamsil-transit-route seoul-data.test`가 3개 파일, 24개 테스트를 통과했다. `npm run lint`, `npm run typecheck` 최종 통과. 최초 전체 타입 검사에서 다른 모듈의 placeId 오류가 발생했으며 공유 트리 재검사에서 해소됐다.
- Claude Code `claude-opus-5-5`가 호출 경로와 코드를 검토했다. 지적에 따라 더 늦은 중간 종착편과 직통편의 혼합, 미상 종착역, 유효 시작일·출처 누락, Worker 운행일 누락 테스트를 추가했다.
- Claude의 첫 실행에서는 명령 권한 매칭으로 테스트가 보류됐다. 정확한 PowerShell 명령으로 다시 의뢰하여 같은 모델이 프로젝트 루트에서 `npm.cmd test -- jamsil-last-train jamsil-transit-route seoul-data.test`(24/24) 및 `npm.cmd run build`(webpack·TypeScript·페이지 생성)을 직접 실행해 통과를 보고했다.
