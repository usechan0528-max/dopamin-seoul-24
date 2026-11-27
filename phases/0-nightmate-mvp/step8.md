# Step 8 · companion-ui

## 선행 작업

- Step 5 `traveler-ui`
- Step 6 `companion-listings`
- Step 7 `room-messaging`

## 읽을 파일

- `AGENTS.md`
- `docs/PRD.md`
- `docs/ARCHITECTURE.md`
- `docs/ADR.md`
- `docs/UI_GUIDE.md`
- `.claude/skills/design-taste-frontend/SKILL.md`
- `src/components/traveler/`
- `src/app/api/listings/`
- `src/services/room-messaging.ts`

## 작업과 산출물

선택한 식사 카드에서 모집 게시→다른 세션의 목록·참여 신청→게시자 승인→채팅을 연결한다. 원문·번역, 마감, 재접속, 나가기·차단·신고 상태를 기기별로 보여준다.

- src/components/companion/
- src/app/rooms/
- tests/e2e/companion-chat.spec.ts

## 검증 명령

프로젝트 루트에서 실행한다.

```sh
npm run test:e2e -- companion-chat
```

## 통과 기준

Playwright의 독립된 두 브라우저 컨텍스트로 신청·승인·첫 대화를 실제 UI에서 완료한다. 식사 뒤 A의 개인 산책 수정은 B와 공유 카드에 나타나지 않는다. 모집 마감 시 혼자 계속할 수 있고 새로고침 뒤 방과 메시지가 복원된다.

## 검증 기록

해당 동작을 재현하는 실패 테스트를 먼저 작성하고 구현 후 같은 테스트를 통과시킨다. `.claude/commands/review.md`에 따라 Claude Opus 5.5가 변경 경로와 검증 결과를 확인한다. 실행 명령과 관찰 결과를 기록하고 필요한 실검증이 실행되지 못하면 사유를 남긴다. 하네스 절차에 따라 이 단계의 상태와 산출물 요약 또는 실패·보류 사유를 phase 인덱스에 기록한다.
