# Step 1 · preference-ranking

## 이전 방문의 추천 반영

먼저 docs/후기-개인화-설계.md 및 src/lib/itinerary-engine.ts, src/types/itinerary.ts, data/seoul/fixtures를 읽는다. 개인 후기와 동일 익명 계정의 다음 여행이 대상이다.

가능한 후보 전체에서 현재 요청을 먼저 적용하고 두 신호를 동점 해소에 쓴다. 기준 순위가 바뀐 후보의 이유, 신호 삭제·충돌·명시 선호 우선·세 번째 후보 진입을 검증한다.

## 검증

실패 테스트를 먼저 확인하고 구현 후 다음 명령을 실행한다.

```powershell
npm test
```
