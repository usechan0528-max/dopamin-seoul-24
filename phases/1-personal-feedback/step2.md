# Step 2 · feedback-api

## 후기 API 연결

먼저 docs/후기-개인화-설계.md 및 worker/plans.ts, worker/feedback.ts를 읽는다. 개인 후기와 동일 익명 계정의 다음 여행이 대상이다.

세션에서 소유자를 확인하고 완료·저장·삭제 및 복원을 연결한다. 신규 일정에만 개인 신호를 주입한다. 읽기 장애와 개인화 끄기는 기본 추천으로 복귀한다.

## 검증

실패 테스트를 먼저 확인하고 구현 후 다음 명령을 실행한다.

```powershell
npm run typecheck
npm test
```
