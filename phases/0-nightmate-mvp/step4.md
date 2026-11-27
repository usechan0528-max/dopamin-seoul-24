# Step 4 · private-plans

## 선행 작업

- Step 2 `itinerary-engine`
- Step 3 `language-input`

## 읽을 파일

- `AGENTS.md`
- `docs/PRD.md`
- `docs/ARCHITECTURE.md`
- `docs/ADR.md`
- `src/lib/itinerary-engine.ts`
- `src/services/language-input.ts`

## 작업과 산출물

Supabase 익명 세션과 개인 일정·버전 RLS를 만든다. POST /api/plans, /api/plans/{id}/revisions, /api/plans/{id}/selections 및 본인 일정 복원 경로를 연결한다. 요청 ID, 기준 버전, 선택 후보, 데이터 사본 ID를 함께 저장한다.

- src/app/api/plans/
- src/services/private-plans.ts
- supabase/migrations/

## 검증 명령

프로젝트 루트에서 실행한다. 이 단계의 저장·권한 동작은 마이그레이션을 적용한 격리 테스트 DB에서 확인한다.

```sh
npm test -- private-plans
```

## 통과 기준

마이그레이션을 적용한 테스트 DB에서 실제 익명 세션 A·B로 검증한다. A의 일정은 재조회되고 B는 조회·수정할 수 없다. 같은 요청 ID 재시도는 중복 버전을 만들지 않는다. 오래된 기준 버전 요청은 충돌과 최신 버전을 돌려주고 선택한 일정은 유지된다.

## 검증 기록

해당 동작을 재현하는 실패 테스트를 먼저 작성하고 구현 후 같은 테스트를 통과시킨다. `.claude/commands/review.md`에 따라 Claude Opus 5.5가 변경 경로와 검증 결과를 확인한다. 실행 명령과 관찰 결과를 기록하고 필요한 실검증이 실행되지 못하면 사유를 남긴다. 하네스 절차에 따라 이 단계의 상태와 산출물 요약 또는 실패·보류 사유를 phase 인덱스에 기록한다.
