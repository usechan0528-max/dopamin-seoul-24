# Step 7 · room-messaging

## 선행 작업

- Step 6 `companion-listings`
- Step 3 `language-input`

## 읽을 파일

- `AGENTS.md`
- `docs/PRD.md`
- `docs/ARCHITECTURE.md`
- `docs/ADR.md`
- `src/app/api/applications/`
- `supabase/migrations/`
- `src/services/language-input.ts`

## 작업과 산출물

방 참여자 전용 원문·언어·순번·번역을 저장한다. 메시지 전송과 순번 이후 재조회 API, Realtime 알림, 나가기·차단·신고 작업을 연결한다. 재접속은 DB에서 누락분을 읽고 요청 ID와 메시지 ID로 재전송을 합친다.

- src/app/api/rooms/
- src/services/room-messaging.ts
- supabase/migrations/

## 검증 명령

프로젝트 루트에서 실행한다. 이 단계의 저장·권한 동작은 마이그레이션을 적용한 격리 테스트 DB에서 확인한다.

```sh
npm test -- room-messaging
```

## 통과 기준

두 익명 세션에서 연결 중단·재접속·동일 요청 재전송 뒤 모든 메시지가 순서대로 한 번씩 보인다. 번역 실패 시 원문이 남는다. 제3자와 퇴장한 사용자는 새 메시지를 읽거나 구독할 수 없다. 차단 뒤 전달이 중단되고 신고가 접수된다.

## 검증 기록

해당 동작을 재현하는 실패 테스트를 먼저 작성하고 구현 후 같은 테스트를 통과시킨다. `.claude/commands/review.md`에 따라 Claude Opus 5.5가 변경 경로와 검증 결과를 확인한다. 실행 명령과 관찰 결과를 기록하고 필요한 실검증이 실행되지 못하면 사유를 남긴다. 하네스 절차에 따라 이 단계의 상태와 산출물 요약 또는 실패·보류 사유를 phase 인덱스에 기록한다.
