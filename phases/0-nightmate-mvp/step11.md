# Step 11 · proposal-ui

## 선행 작업

- Step 8 `companion-ui`
- Step 9 `chat-assistance`
- Step 10 `shared-agreement`

## 읽을 파일

- `AGENTS.md`
- `docs/PRD.md`
- `docs/ARCHITECTURE.md`
- `docs/ADR.md`
- `docs/UI_GUIDE.md`
- `.claude/skills/design-taste-frontend/SKILL.md`
- `src/components/companion/`
- `src/services/chat-assistance.ts`
- `src/services/shared-agreement.ts`

## 작업과 산출물

채팅에 도움 설정, 언어별 같은 제안 카드, 시간 범위·차이·미결 질문, 제안 수정·수락·거절 및 대기·확정 상태를 연결한다. 구버전 충돌과 재접속 시 서버 버전을 다시 표시한다.

- src/components/companion/
- tests/e2e/shared-proposal.spec.ts

## 검증 명령

프로젝트 루트에서 실행한다.

```sh
npm run test:e2e -- shared-proposal
```

## 통과 기준

A는 일본어, B는 중국어 번체로 진입해 같은 약속 ID·장소·시각을 확인한다. 한쪽 수락 후 시간 변경을 보내면 새 카드가 뜨고 이전 약속이 유지된다. 재접속한 B가 최신 안을 보고 두 사람 모두 수락하면 두 기기에 동일한 확정 버전이 나타난다.

## 검증 기록

해당 동작을 재현하는 실패 테스트를 먼저 작성하고 구현 후 같은 테스트를 통과시킨다. `.claude/commands/review.md`에 따라 Claude Opus 5.5가 변경 경로와 검증 결과를 확인한다. 실행 명령과 관찰 결과를 기록하고 필요한 실검증이 실행되지 못하면 사유를 남긴다. 하네스 절차에 따라 이 단계의 상태와 산출물 요약 또는 실패·보류 사유를 phase 인덱스에 기록한다.
