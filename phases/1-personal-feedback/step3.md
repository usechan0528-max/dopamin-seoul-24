# Step 3 · traveler-feedback

## 여행자 후기 화면

먼저 docs/후기-개인화-설계.md 및 src/components/traveler, docs/UI_GUIDE.md, .claude/skills/design-taste-frontend/SKILL.md를 읽는다. 개인 후기와 동일 익명 계정의 다음 여행이 대상이다.

완료·건너뛰기·별점·선택 이유·한 줄 후기·수정·삭제와 개인화 선택을 모바일 및 다섯 로캘에서 확인한다. 오류 시 입력을 보존한다.

## 검증

실패 테스트를 먼저 확인하고 구현 후 다음 명령을 실행한다.

```powershell
npm run lint
npm run test:e2e
```
