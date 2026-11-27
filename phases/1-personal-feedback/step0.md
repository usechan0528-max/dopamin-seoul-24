# Step 0 · visit-feedback

## 방문과 개인 후기 저장

먼저 docs/후기-개인화-설계.md 및 worker/migrations/0004_feedback.sql, worker/feedback.ts, supabase/migrations, tests/visit-feedback.database.test.ts를 읽는다. 개인 후기와 동일 익명 계정의 다음 여행이 대상이다.

본인 일정의 선택된 구간과 버전을 DB에서 확인한다. 완료와 별점 입력을 분리하고 수정·삭제와 재전송, 일정 수정 동시성 및 사용자 간 격리를 검사한다.

## 검증

실패 테스트를 먼저 확인하고 구현 후 다음 명령을 실행한다.

```powershell
npm test
```
