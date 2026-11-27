# Step 9 · chat-assistance

## 선행 작업

- Step 2 `itinerary-engine`
- Step 3 `language-input`
- Step 7 `room-messaging`
- Step 8 `companion-ui`

## 읽을 파일

- `AGENTS.md`
- `docs/PRD.md`
- `docs/ARCHITECTURE.md`
- `docs/ADR.md`
- `src/services/room-messaging.ts`
- `src/services/language-input.ts`
- `src/lib/itinerary-engine.ts`
- `supabase/migrations/`

## 작업과 산출물

PUT /api/rooms/{id}/assistance로 본인의 설정을 바꾼다. 양측 활성 시점 이후 메시지와 공유 구간만 읽어 희망·제약·미결 사항을 추출하고 계획 엔진으로 제안 타당성을 확인한다. 처리 순번, 동의 구간, 근거 메시지, 사본 ID를 기록해 실질적인 변화만 새 버전으로 저장한다.

- src/services/chat-assistance.ts
- src/app/api/rooms/
- supabase/migrations/

## 검증 명령

프로젝트 루트에서 실행한다. 이 단계의 저장·권한 동작은 마이그레이션을 적용한 격리 테스트 DB에서 확인한다.

```sh
npm test -- chat-assistance
```

## 통과 기준

한쪽만 켜면 제안 생성 호출 0회다. 인사로 버전이 늘지 않고 20:40 이후→21:00 이후 변경 시 마지막 주문을 다시 검사한다. 충돌 시 선택지·확인 질문을 준다. 지연 응답, 재처리, 동의 철회·재활성화와 퇴장 시 과거 메시지나 응답이 새 카드로 유입되지 않는다.

## 검증 기록

해당 동작을 재현하는 실패 테스트를 먼저 작성하고 구현 후 같은 테스트를 통과시킨다. `.claude/commands/review.md`에 따라 Claude Opus 5.5가 변경 경로와 검증 결과를 확인한다. 실행 명령과 관찰 결과를 기록하고 필요한 실검증이 실행되지 못하면 사유를 남긴다. 하네스 절차에 따라 이 단계의 상태와 산출물 요약 또는 실패·보류 사유를 phase 인덱스에 기록한다.
