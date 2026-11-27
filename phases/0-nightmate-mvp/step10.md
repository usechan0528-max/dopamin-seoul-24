# Step 10 · shared-agreement

## 선행 작업

- Step 9 `chat-assistance`

## 읽을 파일

- `AGENTS.md`
- `docs/PRD.md`
- `docs/ARCHITECTURE.md`
- `docs/ADR.md`
- `src/services/chat-assistance.ts`
- `src/services/room-messaging.ts`
- `supabase/migrations/`

## 작업과 산출물

POST /api/rooms/{id}/proposals/{version}/acceptances와 거절 처리를 연결한다. 테스트 DB 트랜잭션에서 방·참여자·양측 도움 설정·제안 및 공유 구간 버전을 재검사한다. 같은 버전의 서로 다른 참여자 수락 둘이 모이면 공동 약속 한 건을 확정한다.

- src/services/shared-agreement.ts
- src/app/api/rooms/
- supabase/migrations/

## 검증 명령

프로젝트 루트에서 실행한다. 이 단계의 저장·권한 동작은 마이그레이션을 적용한 격리 테스트 DB에서 확인한다.

```sh
npm test -- shared-agreement
```

## 통과 기준

A의 v1 수락 뒤 v2가 생기면 B의 v1 수락은 충돌과 최신 카드로 응답한다. 양측 v2 동시 수락과 재전송에도 한 번만 확정된다. 거절·철회·퇴장·공유 구간 변경과 경합할 때 무효인 약속이 커밋되지 않는다. 비공개 산책 변경과 한쪽 수락만으로는 기존 약속이 바뀌지 않는다.

## 검증 기록

해당 동작을 재현하는 실패 테스트를 먼저 작성하고 구현 후 같은 테스트를 통과시킨다. `.claude/commands/review.md`에 따라 Claude Opus 5.5가 변경 경로와 검증 결과를 확인한다. 실행 명령과 관찰 결과를 기록하고 필요한 실검증이 실행되지 못하면 사유를 남긴다. 하네스 절차에 따라 이 단계의 상태와 산출물 요약 또는 실패·보류 사유를 phase 인덱스에 기록한다.
