# Step 0 · project-setup

## 선행 작업

- 첫 단계다. 프로젝트 루트에서 현재 하네스와 기존 문서의 위치를 확인한다.

## 읽을 파일

- `AGENTS.md`
- `docs/PRD.md`
- `docs/ARCHITECTURE.md`
- `docs/ADR.md`
- `docs/UI_GUIDE.md`
- `.claude/skills/design-taste-frontend/SKILL.md`

## 작업과 산출물

루트에 Next.js App Router·React·TypeScript·npm 앱을 만든다. build, lint, typecheck, test(Vitest 단발 실행), test:e2e(Playwright)를 등록하고 서로의 테스트 파일을 중복 수집하지 않게 한다. 모바일 첫 화면을 여는 smoke.spec.ts와 기본 단위 테스트를 추가한다.

- package.json
- package-lock.json
- src/app/page.tsx
- vitest.config.ts
- playwright.config.ts

## 검증 명령

프로젝트 루트에서 실행한다. smoke 검증에 필요한 Playwright 브라우저를 준비한다.

```sh
npm ci
npm run build
npm run lint
npm run typecheck
npm test
npm run test:e2e -- smoke
```

## 통과 기준

잠금 파일로 재설치 후 모든 명령이 성공한다. Playwright가 앱을 기동하고 모바일 뷰포트에서 실제 페이지 제목을 확인한다. 기존 하네스 파일과 문서를 보존한다.

## 검증 기록

해당 동작을 재현하는 실패 테스트를 먼저 작성하고 구현 후 같은 테스트를 통과시킨다. `.claude/commands/review.md`에 따라 Claude Opus 5.5가 변경 경로와 검증 결과를 확인한다. 실행 명령과 관찰 결과를 기록하고 필요한 실검증이 실행되지 못하면 사유를 남긴다. 하네스 절차에 따라 이 단계의 상태와 산출물 요약 또는 실패·보류 사유를 phase 인덱스에 기록한다.
