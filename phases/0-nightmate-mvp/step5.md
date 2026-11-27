# Step 5 · traveler-ui

## 선행 작업

- Step 4 `private-plans`

## 읽을 파일

- `AGENTS.md`
- `docs/PRD.md`
- `docs/ARCHITECTURE.md`
- `docs/ADR.md`
- `docs/UI_GUIDE.md`
- `.claude/skills/design-taste-frontend/SKILL.md`
- `src/app/page.tsx`
- `src/app/api/plans/`
- `src/services/language-input.ts`

## 작업과 산출물

모바일에서 음성 전사문 편집→요청→후보 비교→선택→수정·복원을 연결한다. 후보마다 순서·비용·도보·도착 여유·근거와 변경 전후를 표시한다. 한글 장소명, 입구 사진·확인일, 큰길 근거, 외부 지도와 한국어 문의 문장을 포함한다.

- src/app/page.tsx
- src/components/traveler/
- tests/e2e/solo-trip.spec.ts

## 검증 명령

프로젝트 루트에서 실행한다.

```sh
npm run test:e2e -- solo-trip
```

## 통과 기준

성수 식당을 고정하고 30분 연장하면 산책·도착 여유만 조건에 맞게 바뀐다. 0개 후보의 수정 선택지, 확인 질문, 마이크 거부 후 텍스트 제출, 새로고침 복원이 동작한다. 한국어·영어·일본어·중국어 간체/번체 화면에서 실제 모바일 너비로 입력·선택·읽기를 확인한다.

## 검증 기록

해당 동작을 재현하는 실패 테스트를 먼저 작성하고 구현 후 같은 테스트를 통과시킨다. `.claude/commands/review.md`에 따라 Claude Opus 5.5가 변경 경로와 검증 결과를 확인한다. 실행 명령과 관찰 결과를 기록하고 필요한 실검증이 실행되지 못하면 사유를 남긴다. 하네스 절차에 따라 이 단계의 상태와 산출물 요약 또는 실패·보류 사유를 phase 인덱스에 기록한다.
