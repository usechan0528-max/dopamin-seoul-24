# Step 2 · itinerary-engine

## 선행 작업

- Step 1 `seoul-data`

## 읽을 파일

- `AGENTS.md`
- `docs/PRD.md`
- `docs/ARCHITECTURE.md`
- `docs/ADR.md`
- `src/types/seoul-data.ts`
- `src/services/seoul-data.ts`

## 작업과 산출물

plan(request, snapshot)과 revise(selected, change, snapshot)는 이동편과 약속 기한까지 검사해 후보 최대 2개 또는 충돌 이유를 반환한다. 예산·주문·개방·승차·도착 조건을 먼저 적용하고 취향, 도보 선호, 도착 여유로 정렬한다. 재계산은 완료 구간과 잠근 장소를 유지한다.

- src/lib/itinerary-engine.ts
- src/types/itinerary.ts

## 검증 명령

프로젝트 루트에서 실행한다.

```sh
npm test -- itinerary-engine
```

## 통과 기준

막차 23:40, 도보 10분, 탑승 여유 5분이면 출발 한계는 23:25다. 식사를 23:20까지 연장했을 때 산책 상한이 5분이다. 막차 탑승 후 약속에 늦는 후보, 필수 비용 미확인 후보, 도착 전에 닫는 화장실을 제외한다. 자정 경계와 0·1·2안의 결과를 검증한다.

## 검증 기록

해당 동작을 재현하는 실패 테스트를 먼저 작성하고 구현 후 같은 테스트를 통과시킨다. `.claude/commands/review.md`에 따라 Claude Opus 5.5가 변경 경로와 검증 결과를 확인한다. 실행 명령과 관찰 결과를 기록하고 필요한 실검증이 실행되지 못하면 사유를 남긴다. 하네스 절차에 따라 이 단계의 상태와 산출물 요약 또는 실패·보류 사유를 phase 인덱스에 기록한다.
