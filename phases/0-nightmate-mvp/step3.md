# Step 3 · language-input

## 선행 작업

- Step 2 `itinerary-engine`

## 읽을 파일

- `AGENTS.md`
- `docs/PRD.md`
- `docs/ARCHITECTURE.md`
- `docs/ADR.md`
- `src/types/itinerary.ts`
- `src/lib/itinerary-engine.ts`

## 작업과 산출물

한국어·영어·일본어·중국어 동일 과제 음성으로 후보 공급사를 비교해 선택 근거를 ADR에 기록한다. transcribe(audio, locale), interpret(text, context), translate(text, locale)를 서버에서 호출한다. 결과는 검증된 장소 ID·원·서울 날짜·분 단위 조건 또는 확인 질문이다. 전사와 요청 제출을 분리한다.

- src/services/language-input.ts
- src/types/language.ts
- docs/ADR.md

## 검증 명령

프로젝트 루트에서 실행한다.

```sh
npm test -- language-input
```

## 통과 기준

언어별 고정 입력의 장소·비용·도착시각이 같은 계산 결과로 이어진다. ‘9시 이후’는 범위로 보존하고 모호한 장소는 질문한다. 모델 오류·잘못된 ID·전사 실패를 재현해 텍스트 입력 또는 재시도가 가능하다. 자동 검증과 별도로 4개 언어 실제 녹음의 인식 결과·조건 오류와 공급사 선택 근거를 확인한다.

## 검증 기록

해당 동작을 재현하는 실패 테스트를 먼저 작성하고 구현 후 같은 테스트를 통과시킨다. `.claude/commands/review.md`에 따라 Claude Opus 5.5가 변경 경로와 검증 결과를 확인한다. 실행 명령과 관찰 결과를 기록하고 필요한 실검증이 실행되지 못하면 사유를 남긴다. 하네스 절차에 따라 이 단계의 상태와 산출물 요약 또는 실패·보류 사유를 phase 인덱스에 기록한다.
