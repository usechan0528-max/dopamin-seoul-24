# Step 1 · seoul-data

## 선행 작업

- Step 0 `project-setup`

## 읽을 파일

- `AGENTS.md`
- `docs/PRD.md`
- `docs/ARCHITECTURE.md`
- `docs/ADR.md`
- `package.json`
- `vitest.config.ts`

## 작업과 산출물

loadSnapshot(id)에서 장소·행사·화장실·정류소·이동 구간을 공통 ID로 읽는다. 자료별 출처, 기준일·요일, 확인 시각, 예정/현장 확인 여부와 사본 ID를 보존한다. 실제 자료와 시간 경계 테스트용 예제는 분리한다. 성수~잠실 장소 6곳은 확보 목표다.

- src/types/seoul-data.ts
- src/services/seoul-data.ts
- data/seoul/

## 검증 명령

프로젝트 루트에서 실행한다.

```sh
npm test -- seoul-data
```

## 통과 기준

출처 누락과 끊긴 구간 참조를 검출한다. 같은 정류소명의 반대 방향을 구분하고 자정을 넘는 개방시간을 다음 날까지 읽는다. 원본 API 장애 시 기준일을 포함한 사본을 반환한다. 마지막 주문·입구·큰길 정보에는 확인 상태가 남는다.

## 검증 기록

해당 동작을 재현하는 실패 테스트를 먼저 작성하고 구현 후 같은 테스트를 통과시킨다. `.claude/commands/review.md`에 따라 Claude Opus 5.5가 변경 경로와 검증 결과를 확인한다. 실행 명령과 관찰 결과를 기록하고 필요한 실검증이 실행되지 못하면 사유를 남긴다. 하네스 절차에 따라 이 단계의 상태와 산출물 요약 또는 실패·보류 사유를 phase 인덱스에 기록한다.
