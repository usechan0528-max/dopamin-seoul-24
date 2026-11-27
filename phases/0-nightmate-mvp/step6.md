# Step 6 · companion-listings

## 선행 작업

- Step 4 `private-plans`
- Step 5 `traveler-ui`

## 읽을 파일

- `AGENTS.md`
- `docs/PRD.md`
- `docs/ARCHITECTURE.md`
- `docs/ADR.md`
- `src/services/private-plans.ts`
- `supabase/migrations/`
- `src/components/traveler/`

## 작업과 산출물

선택한 구간만 복사해 목록 조회·모집·신청·승인을 제공한다. POST /api/listings, /api/listings/{id}/applications, /api/applications/{id}/approval을 연결한다. 승인자 권한, 모집 마감·정원, 참여자 등록·방 개설을 DB에서 일관되게 적용한다.

- src/app/api/listings/
- src/app/api/applications/
- supabase/migrations/

## 검증 명령

프로젝트 루트에서 실행한다. 이 단계의 저장·권한 동작은 마이그레이션을 적용한 격리 테스트 DB에서 확인한다.

```sh
npm test -- companion-listings
```

## 통과 기준

테스트 DB에서 두 신청을 동시에 승인해도 참가자 1명과 방 1개만 추가된다. 재신청·중복 승인은 중복 행을 만들지 않는다. 마감 후 승인은 거절한다. 공개 모집에 개인 목적지나 이후 일정이 없고 모집 실패·만료 뒤에도 개인 일정은 유지된다.

## 검증 기록

해당 동작을 재현하는 실패 테스트를 먼저 작성하고 구현 후 같은 테스트를 통과시킨다. `.claude/commands/review.md`에 따라 Claude Opus 5.5가 변경 경로와 검증 결과를 확인한다. 실행 명령과 관찰 결과를 기록하고 필요한 실검증이 실행되지 못하면 사유를 남긴다. 하네스 절차에 따라 이 단계의 상태와 산출물 요약 또는 실패·보류 사유를 phase 인덱스에 기록한다.
