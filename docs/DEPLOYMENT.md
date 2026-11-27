# Cloudflare API와 Vercel 웹 배포

## 로컬 검증

Node.js 24 LTS와 npm으로 루트에서 `npm ci`를 실행한다. `npm run api:dev`는 로컬 D1에 마이그레이션을 적용하고 Worker를 8787번 포트에서 실행한다. 다른 터미널에서 `npm run dev`로 웹을 시작한다. 개인 일정과 채팅을 포함한 브라우저 요청은 같은 출처의 `/api/*`를 통해 Worker에 전달된다.

`npm run typecheck`, `npm run lint`, `npm test`, `npm run test:e2e`, `npm run build`, `npm run api:check`로 검증한다. Playwright는 별도 로컬 D1과 Worker를 사용한다.

## Cloudflare

1. 대상 계정에 `npx wrangler login`으로 로그인한다. CI에서는 해당 계정의 Workers 배포와 D1 관리에 필요한 권한을 가진 토큰을 비밀 변수로 제공한다.
2. 새 환경에 DB가 아직 없을 때만 `npx wrangler d1 create seoul-nightmate`로 DB를 만들고 출력된 `database_id`를 루트 wrangler.jsonc의 DB 바인딩에 추가한다. 이미 wrangler.jsonc에 등록된 DB는 같은 이름으로 다시 만들지 않고 해당 계정·ID를 확인한다.
3. 대상 DB와 계정을 확인한 뒤 `npm run api:migrate:remote`를 실행한다. `npm run api:deploy`로 API와 방별 Durable Object를 배포한다. Worker의 공개 HTTPS 주소를 기록한다.
4. 음성 전사는 Worker의 Workers AI 바인딩을 사용한다. Gemini 기반 해석·번역을 사용할 때는 `npx wrangler secret put GEMINI_API_KEY`로 키를 입력하고 `NIGHTMATE_LANGUAGE_MODEL`에 사용할 모델 ID를 설정한다. 고정된 텍스트 시연에는 모델 키가 필요하지 않다.

## Vercel

프로젝트 루트를 기준으로 Next.js 프로젝트를 연결하고 Node.js 24.x를 선택한다. Preview 환경 변수 `CLOUDFLARE_API_ORIGIN`에 Cloudflare Worker의 HTTPS origin을 지정한 뒤 미리보기를 배포한다. 이 값은 빌드 시점에 읽는다. 웹소켓은 브라우저에서 Worker로 직접 연결하고 티켓 발급은 웹과 같은 출처에서 처리한다. 커스텀 도메인을 쓰는 경우 Worker의 `PUBLIC_REALTIME_ORIGIN`을 해당 공개 Worker origin으로 설정할 수 있다.

서로 다른 두 브라우저에서 익명 일정 생성·복원, 다른 사람의 비공개 일정 접근 거부, 동행 승인, 채팅 재접속과 제안 수락을 확인한다. 운영 환경에서는 운영용 DB·Worker를 사용하고 Vercel Production의 origin을 지정한다. 기존 Supabase의 사용자 세션과 저장된 자료를 이전하려면 별도의 데이터 이관이 필요하다.
