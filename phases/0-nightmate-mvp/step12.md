# Step 12 · demo-verification

## 선행 작업

- Step 0 `project-setup`
- Step 1 `seoul-data`
- Step 2 `itinerary-engine`
- Step 3 `language-input`
- Step 4 `private-plans`
- Step 5 `traveler-ui`
- Step 6 `companion-listings`
- Step 7 `room-messaging`
- Step 8 `companion-ui`
- Step 9 `chat-assistance`
- Step 10 `shared-agreement`
- Step 11 `proposal-ui`

## 읽을 파일

- `AGENTS.md`
- `docs/PRD.md`
- `docs/ARCHITECTURE.md`
- `docs/ADR.md`
- `docs/UI_GUIDE.md`
- `.claude/skills/design-taste-frontend/SKILL.md`
- `package.json`
- `data/seoul/`
- `tests/e2e/solo-trip.spec.ts`
- `tests/e2e/companion-chat.spec.ts`
- `tests/e2e/shared-proposal.spec.ts`

## 작업과 산출물

성수 식사→산책→잠실 약속으로 1인 일정과 2인 동행을 한 흐름으로 시연한다. 실제 기기 2대, 네 언어 음성, 두 익명 세션, 기준일이 있는 시연 자료를 준비한다. Claude Opus 5.5가 변경 경로와 회귀를 직접 검수한다. Daybreak에서 대상 저장소·리비전을 점검하고 실행 ID·상태·발견 사항을 기록한다.

- 검증한 리비전의 테스트·실기기·보안 검수 결과

## 검증 명령

프로젝트 루트에서 실행한다.

```sh
npm ci
npm run build
npm run lint
npm run typecheck
npm test
npm run test:e2e
```

## 통과 기준

전체 자동 검사가 성공하고 두 휴대폰에서 전사문 수정·30분 연장·동행 합의가 완료된다. 네 언어 입력의 계산 결과와 간체·번체의 약속이 일치한다. 마이크 거부·AI 실패·서울시 API 장애·네트워크 재접속을 재현한다. 실제 답사·확인 시점과 미확인 구간을 구분하고, 검수 결과에는 명령·통과/실패·미실행 사유와 Daybreak 실제 상태를 남긴다.

## 검증 기록

### 단계별 회귀 실행표

아래 필터는 프로젝트 루트에서 실행한다. 결과에는 리비전, 실제 실행한 테스트 이름·개수, 실패·건너뜀과 사유를 함께 기록한다. DB 테스트가 생략된 Vitest 성공은 DB 검증 칸을 채우지 않는다. 병렬 개발 중 `npm ci`는 다른 담당자가 사용하는 `node_modules`를 교체하므로 통합할 리비전의 별도 임시 복사본에서 실행한다.

| 단계 | 명령 | 필요한 환경과 관찰값 |
|---|---|---|
| 0 | 위 회귀 명령의 마지막 줄을 `npm run test:e2e -- smoke`로 실행 | 잠금 파일, Playwright 브라우저, 비어 있는 앱 포트. 모바일 페이지 제목 확인 |
| 1 | `npm test -- seoul-data` | 기준일 있는 사본, API 오류 대역. 정류소 방향·자정·출처와 확인 상태 |
| 2 | `npm test -- itinerary-engine` | 고정 비용·시각·방향 자료. 도착 기한과 마지막 주문을 독립 판정 |
| 3 | `npm test -- language-input` | 네 언어 고정 입력과 모델·전사 오류 대역. 실제 녹음은 아래 표에서 별도 판정 |
| 4 | `npm test -- private-plans` | 마이그레이션 적용한 격리 Supabase와 익명 로그인. A만 일정 조회·수정, 재시도 1건, 구버전 충돌 |
| 5 | `npm run test:e2e -- solo-trip` | 앱·브라우저·개인 일정 저장. 전사 수정, 마이크 거부, 식당 잠금, 새로고침 복원 |
| 6 | `npm test -- companion-listings` | 테스트 DB, 모집자와 독립된 신청자 2명. 동시 승인 뒤 방 하나와 동행 한 명 |
| 7 | `npm test -- room-messaging` | 익명 로그인·Realtime, 참여자 A/B와 제3자 C. 재접속 순서·중복·권한 확인 |
| 8 | `npm run test:e2e -- companion-chat` | 독립 컨텍스트 2개. 식사만 공개, 신청·승인·채팅, 비공개 산책 변경 격리 |
| 9 | `npm test -- chat-assistance` | 모델 호출 횟수와 지연 응답을 관찰할 대역. 한쪽 동의 시 0회, 철회 뒤 늦은 응답 폐기 |
| 10 | `npm test -- shared-agreement` | 독립 수락 요청과 테스트 DB. 동일 버전에서 두 사람 수락 시 한 번만 확정 |
| 11 | `npm run test:e2e -- shared-proposal` | A 일본어·B 번체. 재접속 뒤 최신 카드, 약속 ID·장소·시각·버전 일치 |
| 12 | 위 여섯 명령 순차 실행 | 같은 리비전의 코드·마이그레이션·시연 자료, 아래 실기기 기록, Claude 리뷰와 Daybreak 실행 결과 |

### 실기기 시연표

휴대폰 A와 패드 B에서 같은 HTTPS 주소를 열고 독립 익명 세션을 만든다. Step 12 원문이 요구하는 휴대폰 2대 조합도 따로 기록한다. 기기·OS·브라우저, 앱 리비전, 서울 기준 여행 날짜, 사본 ID와 기준일을 적는다. 언어마다 새 개인 일정에서 시작한다. 아래 입력은 회귀용 합성 사본 `boundary-2026-11-27`의 요청과 같다.

| 녹음 | 기기 | 읽을 문장 |
|---|---|---|
| 한국어 | A | 11월 27일 밤 10시 15분에 성수에서 출발해요. 식사가 우선이고 예산은 2만 원이에요. 28일 0시 15분까지 잠실에 도착해야 해요. |
| 영어 | B | I leave Seongsu at 10:15 p.m. on November 27. Dinner comes first, my budget is 20,000 won, and I need to reach Jamsil by 12:15 a.m. on November 28. |
| 일본어 | A | 11月27日22時15分に聖水を出発します。夕食を優先し、予算は2万ウォンです。28日0時15分までに蚕室に着きたいです。 |
| 중국어 | B | 我11月27日晚上10点15分从圣水出发，优先安排晚饭，预算是两万韩元，必须在28日凌晨零点15分前到达蚕室。 |

1. 각 녹음의 최초 전사와 잘못 인식된 장소·금액·시각을 기록한다. 전사 편집 후 제출하여 같은 날짜·장소 ID·예산·기한이 전달되는지 확인한다. 네 결과의 후보별 장소 ID, 비용(원), 서울 도착 시각을 대조한다. 음성 인식 오류와 편집 후 계산 결과를 따로 기록한다.
2. A에서 식당을 고정하고 30분 연장을 적용한다. 고정 회귀 자료에서는 막차 23:40에서 도보 10분과 탑승 여유 5분을 빼면 출발 한계가 23:25다. 식사 종료가 23:20이면 산책은 최대 5분이다. 도착 전 닫는 화장실은 제외되고 최종 기한을 넘으면 충돌 조건이 보여야 한다. 입구 사진·마지막 주문·이동 구간별로 실제 확인 시점과 미확인 표시를 읽는다.
3. A(일본어)가 식사만 공개하고 B(중국어 번체)가 신청한다. 승인 후 각 기기에서 첫 메시지를 보낸다. A의 개인 산책 수정 뒤 B의 화면을 확인한다. 한쪽만 도움을 켠 상태와 양쪽 모두 켠 상태에서 각각 메시지를 보내고 제안 생성 횟수를 대조한다.
4. 확정 약속을 하나 만든 뒤 변경안을 낸다. A만 수락하고 시간을 다시 바꾼다. B를 오프라인으로 전환했다 복귀시켜 최신 제안을 확인한다. 구버전 수락과 재전송 후 기존 약속이 유지되고 두 사람이 최신 버전을 수락할 때 한 번 갱신되는지 확인한다. B에서 간체·번체를 전환하여 같은 약속 ID·장소·시각·버전을 대조한다.
5. 마이크 거부 후 텍스트로 같은 요청을 완료한다. 전사·번역·제안을 각각 실패시켜 원문과 재시도 경로를 확인한다. 서울시 API가 실패하면 사본의 기준일을 확인한다. 방 연결을 끊은 동안 보낸 메시지가 복귀 뒤 순서대로 한 번씩 표시되는지 확인한다. 각 장애의 재현 방법과 실제 관찰값을 남긴다.

### 최초 준비 점검 (2026-11-27, KST)

- Playwright 수집 재확인(`npm run test:e2e -- --list`): smoke 1건, 개인 화면 6건, 동행 목록 진입 1건. 당시 설정은 Pixel 7 에뮬레이션이며 단말 접속과 독립 2세션 동기화는 미검증이다. 리허설마다 HTTP 가로채기 여부, 인메모리 저장 여부, 실제 테스트 DB 사용 여부를 적는다.
- `npm test -- private-plans`: 마이그레이션 검사 1건 통과, 실제 DB 검사 1건 생략. 실행 프로세스에 세 TEST_SUPABASE 환경 변수가 없었다.

- 루트 manifest와 잠금 파일이 생성된 시점에 파일 존재 검사를 실행했다. smoke 외 `solo-trip.spec.ts`, `companion-chat.spec.ts`, `shared-proposal.spec.ts` 세 파일이 없어 통합 E2E 준비 검사는 실패했다. 이는 준비 상태 관찰이며 앱 동작 실패 건수로 집계하지 않는다.
- 개인 일정 DB 테스트는 `TEST_SUPABASE_URL`, `TEST_SUPABASE_ANON_KEY`, `TEST_SUPABASE_SERVICE_ROLE_KEY`를 사용한다. 세 값이 모두 없을 때 테스트를 건너뛰므로 실제 실행 건수를 확인한다. 실기기 시연에는 두 휴대폰에서 접근 가능한 앱과 동일 DB가 필요하다.

### 병렬 개발 중 재검증 (2026-11-27, KST)

- Claude Code `claude-opus-5-5`가 Step 1·2 호출 경로를 검토했다. 최초 호출에서 실행 권한 제한이 발생하여 재호출했다. 직접 실행한 `npm.cmd test -- seoul-data` 4건, `npm.cmd test -- itinerary-engine` 9건 통과, 실패·생략 0건. 서울시 공식 자료는 권역 ID 6개이며 가격·길·입구를 현장 검증한 자료는 없다. 계산 리허설은 합성 사본으로 진행한다.
- Tinbase(PGlite) 격리 환경을 읽어 `node --env-file=<rehearsal.env> node_modules/vitest/vitest.mjs run private-plans` 실행. 4개 파일 4건 통과, 생략 0건. 정식 Supabase 대상 실행은 별도 확인이 필요하다.
- 3100 개발 서버에서 Playwright Chromium의 독립 Pixel 7(412px)과 iPad 7세대(810px) 컨텍스트로 각각 `/`, `/rooms`를 직접 열었다. HTTP 가로채기 없음. 4개 요청 모두 HTTP 500. Next 오류는 `src/components/companion/proposals/index.ts`가 내보내는 `./proposal-panel` 파일 부재였다. 당시 Step 11 구현 중으로 화면·DB 경로 판정 보류.
- 해당 모듈 추가 뒤 같은 서버에서 동행 목록 진입이 통과했다. 2세션 동행 테스트는 Tinbase의 `auth.signInAnonymously()`에서 HTTP 요청 제한(`Request rate limit reached`)으로 중단됐다. 신청·승인 전에 발생했다. 통합 담당자는 격리 DB의 익명 가입 한도를 확인해야 한다.
- 23:20 작업 트리 전체 Vitest는 50 통과·3 실패·1 생략. 날짜가 지난 필수 근거, 출발지 동명, 한국어 ‘밤 9시’ 범위의 개발 중인 회귀 테스트 3건이 실패했다. 같은 코드를 다시 검사할 때 확인한다.

### QA DB 전환 후 결과

- 3100 서버와 테스트 모두 전용 `%TEMP%/nightmate-integration/qa.env`(Tinbase 54684)를 사용한다. 54683은 기기 시연 전용이다. QA DB 전환 후 전체 Vitest 62 통과·1 생략. 앞서 실패한 3건은 통과했다. 생략된 동시 수락 검사는 별도 PostgreSQL과 `TEST_PROPOSAL_DATABASE_URL`을 사용한다.
- Step 1·2 보완 후 Claude Opus 5.5와 통합 QA가 각각 `npm test -- seoul-data itinerary-engine` 16/16 통과를 확인했다. 고정 회귀 사본의 두 후보는 13,550원 및 11,050원, 다음 날 00:02 도착이다. 이를 근거로 Step 1·2를 완료 처리했다.
- Step 3 담당 실행에서 결정적 텍스트·전사 대역 35건 통과. Claude 직접 검증은 마지막 자정 수정 전 34건이다. 네 언어 실제 녹음·공급사 비교는 미실행. Step 4는 PGlite·Tinbase에서 6/6, Claude 직접 검증 4/4였고 GoTrue·PostgREST의 정식 Supabase 배포는 미검증이다.
- 루트 3100에서 처음 수행한 17건 E2E 중 14건 통과. 동행 재접속 중 탐색 중단, Step 11 준비 데이터의 필수 `source_plan_id` 누락, 한국어 30분 변경 후 산책 표시 대기 실패가 있었다. 담당 채팅 재실행에서 동행 2/2 및 smoke·개인 화면 14/14 통과. 음성 전사 편집은 `/api/transcribe` 응답 대역을 사용한다.
- LAN 생산 빌드에서 휴대폰 390×844·패드 820×1180 독립 Chromium 세션으로 개인 일정 저장과 30분 연장 → 두 사람 모집·신청·승인 → 메시지 → 시간 변경과 양쪽 수락 → 새로고침 후 약속 복원을 확인했다. 담당 실행 결과와 캡처 3장은 `output/demo/two-devices/verified.json` 및 같은 폴더의 PNG에 있다. HTTP 가로채기 없이 실제 Next HTTP, Tinbase SQL과 규칙 기반 텍스트를 사용했다. 물리 기기·실제 음성 측정은 남아 있다.
- 이후 메인 채팅을 통해 사용자가 휴대폰과 패드에서 LAN 주소를 열어 양쪽 화면에 22:40 약속이 표시되는 것을 확인했다. 이 실기기 확인은 접속 및 약속 시각 표시까지다. 동일 ID·버전·재접속 증거는 위 자동 실행에서 얻었다. 실기기별 전사 편집·연장 관찰 및 네 언어 음성 파일은 별도 확인 대상이다.
- Daybreak 저장소 ID `github-1473272062`의 워크플로 목록을 조회한 결과 0건, 다음 페이지 없음. MVP는 작업 트리에 있으며 원격 HEAD에는 구현이 없어 대상 리비전의 실행 ID·발견 사항은 미확보다.
- 한국어 최종 30분 연장 시나리오를 포함해 Step 0·5 담당의 생산 빌드 smoke·solo-trip 16/16. 디자인 게이트 12개 항목 실패, 320~1440px 가로 넘침 검사 통과. Step 6~8 담당이 네이티브 PostgreSQL 18을 포함한 Vitest 3/3 및 독립 휴대폰·패드 프로필 E2E 2/2를 확인했다.
- 간체·번체 약속 일치 검증 1/1 통과. QA DB와 3100에서 Step 11 E2E의 수락 뒤 B의 언어를 번체 → 간체 → 번체로 바꿨다. 화면 번역이 바뀌어도 약속 ID와 장소(시연 식당 A), 시각(2026-11-27 21:00 KST)이 같았다. HTTP 가로채기 없이 격리 DB를 사용했다. 이 검사는 테스트 계정 2개와 미리 만든 방으로 시작하므로 익명 가입은 별도 동행 시나리오의 증거를 사용한다.
- 사용자에게 네 언어 녹음 파일 위치를 확인했으며 경로 미상이다. 프로젝트 파일 검색에서도 실제 녹음 파일을 찾지 못했다. 음성 인식률과 실기기 전사·연장 결과는 미측정으로 기록한다.
- 임시 사본 `e5389c2fc3d146d1d370437f84d163e0714134dd243a1f5865984cffbdc98bef`에서는 설치·빌드·린트·타입 검사가 통과했고 Vitest 64 통과·1 생략, E2E 15 통과·4 실패였다. 이후 루트 3100 최신 작업 트리와 QA DB에서 `playwright test --workers=1` 전체 19/19 통과. 결과가 다른 두 시점의 코드를 구분한다.
- 방문 기록 기능이 추가된 직후 04~10만 적용된 기존 54684 QA DB에서 일정 변경 API가 503을 반환했다. 네이티브 PostgreSQL 18에 전체 마이그레이션을 별도로 적용하여 동시 수락 검사까지 실행한 Vitest는 73 통과·1 실패(개인 일정 수정)·0 생략. 실패 건은 54684에서 단독 재현했다. `202611271300_visit_feedback.sql`을 적용한 뒤 변경 API를 재검증해야 한다.

### 최종 통합 회귀 (2026-11-27 23:39 KST)

작업 트리에서 앱 소스, 테스트, SQL, 잠금 파일과 앱 설정을 새 임시 폴더로 복사했다. 복사 직후 상대 경로를 정렬하고 각 경로와 파일 내용 사이에 NUL을 넣어 계산한 SHA-256은 `c59553c5cc7a12d1c1e1a2ecf8623ea759ac0d0fb950d32d373984360186ee57`이다. Git 원격의 커밋 SHA와는 별개의 값이다.

| 같은 사본에서 실행한 명령 | 결과 |
|---|---|
| `npm ci --offline --no-audit` | 성공. 로컬 npm 캐시로 잠금 파일의 413개 패키지 설치 |
| `npm run build` | Next.js 생산 빌드 성공 |
| `npm run lint` / `npm run typecheck` | 각각 종료 코드 0 |
| `npm test` | 18개 파일 75/75 통과, 실패·생략 0. Tinbase HTTP와 독립 PostgreSQL 18을 함께 사용해 동시 수락 테스트까지 실행 |
| `npm run test:e2e -- --workers=1 --reporter=line` | 같은 생산 빌드에서 21/21 통과(45.7초), 실패·생략 0. 익명 세션, 합의, 30분 연장, 방문 기록 포함 |

이 실행에는 04~13 마이그레이션을 전부 적용한 전용 Tinbase와 네이티브 PostgreSQL을 사용했다. 앞서 재현한 방문 이후 일정 수정 503은 해소됐다. HTTP 대역은 전사 응답·오류 등 해당 테스트에만 들어간다. 실제 공급사 전사나 정식 Supabase 배포를 이 실행으로 판정하지 않는다. 통합 스냅샷 전체에 대한 Claude 리뷰와 Daybreak 스캔도 남아 있다.

프로젝트 루트의 Claude Code에 `--model claude-opus-5-5`로 최종 사본과 수용 기준을 전달했다. 실제 응답은 5시간 사용 한도 도달, 재설정 예정 11월 28일 01:40 KST였다. 이 호출의 검수·테스트 실행 결과는 없다.
- Daybreak bootstrap에서 접근과 GitHub 연결을 확인했고 저장소 검색에서 `usechan0528-max/dopamin-seoul-24`를 확인했다. 최초 로컬 HEAD는 `f4a81d7721218d0264cf74576fa1c04fa3ef437b`이며 병렬 구현은 작업 트리에 있다. 통합 구현 리비전의 스캔은 미실행이다. 실행 ID와 발견 사항은 아직 없다.

`.claude/commands/review.md`에 따라 Claude Opus 5.5가 변경 경로와 검증 결과를 확인한다. 실행 명령과 관찰 결과를 기록하고 필요한 실검증이 실행되지 못하면 사유를 남긴다. 하네스 절차에 따라 이 단계의 상태와 산출물 요약 또는 실패·보류 사유를 phase 인덱스에 기록한다.
