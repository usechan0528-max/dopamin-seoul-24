# Step 4 · return-trip

## 다음 여행 검증

먼저 docs/후기-개인화-설계.md 및 tests/e2e/return-trip.spec.ts, tests/return-trip.integration.test.ts, playwright.config.ts, .claude/commands/review.md를 읽는다. 개인 후기와 동일 익명 계정의 다음 여행이 대상이다.

같은 계정의 다음 일정과 다른 계정의 기본 순서를 비교한다. 설정된 환경, 실제 실행 결과와 미검증 항목을 기록한다. Claude Opus 5.5에 수용 기준을 전달하고 검수 결과 또는 보류 사유를 기록한다.

## 검증

실패 테스트를 먼저 확인하고 구현 후 다음 명령을 실행한다.

```powershell
npm run build
npm test
npm run test:e2e
```

## 로컬 검증 기록 · 2026-11-27

- 성수~잠실 시연 사본에서 22:15 첫 일정의 산책 구간을 완료하고 5점과 산책 이유를 저장했다. 같은 익명 쿠키로 22:50 출발 새 일정을 요청하자 식당 B와 산책을 포함한 후보가 1위로 올라갔다. 별도 브라우저 컨텍스트와 개인화 끄기에서는 식당 A가 먼저 나왔다. 오늘 식사 선호가 우선되고, 지난 방문의 후기 삭제 후 기본 순서가 복원됨을 확인했다. 고정 데이터가 적용되는 같은 날짜에 별도 일정을 생성했다.
- tests/e2e/return-trip.spec.ts는 Next.js, 로컬 Worker, 로컬 D1을 HTTP 가로채기 없이 사용한다. tests/e2e/feedback-ui.spec.ts는 API 대역으로 저장 실패 시 재시도, 다섯 로캘과 모바일 편집을 검사한다.
- npm run typecheck 및 npm run build 통과. npm test 통과 82건, 별도 DB 접속 환경이 필요한 테스트 3건 생략.
- claude-opus-5-5에 .claude/commands/review.md와 변경 범위·수용 기준을 전달했다. CLI가 5시간 사용 한도로 검수 전에 종료해 Claude 검수는 보류했다.
- 전체 브라우저 테스트는 공유 개발 서버의 재시작·세션 오류 이후 별도 작업 사본과 독립 포트의 Next.js, Worker, 깨끗한 로컬 D1에서 다시 실행했다. npm run test:e2e -- --workers=1 결과 22건 모두 통과했다.
