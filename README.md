# 성북동 산책 방탈출 진행 사이트

## 팀 코드

| 팀 | 코드 | 루트 (R1 → R9) |
|---|---|---|
| 1팀 | `team1` | G B E C F D H A G |
| 2팀 | `team2` | G D C E A H B F G |
| 3팀 | `team3` | G F D B H A E C G |
| 4팀 | `team4` | G C F D B E A H G |
| 5팀 | `team5` | G E H A D F C B G |
| 6팀 | `team6` | G H A F C B D E G |
| 7팀 | `team7` | G A B H E C F D G |

대소문자, 띄어쓰기는 구분하지 않습니다.

## 진행 흐름
팀 코드 입력 → 미션마다 한 페이지(#m1 ~ #m9) → 정답이면 그 페이지에 입력한 정답과 조각(R1 내 … R8 재)이 표시됨 → 마지막 G 비밀번호 → 결과 페이지(#end)에 최종 메시지 "내년 본인 학교 부재" + 기록표.

- "◀ 이전 / 다음 ▶", 휴대폰 뒤로 가기, 위쪽 진행 막대로 이미 푼 미션을 다시 볼 수 있습니다 (입력한 정답이 보임).
- 아직 풀지 않은 미션으로는 건너뛸 수 없습니다.

## 파일
- `game.json` — **유일하게 고칠 파일** (팀 코드, 루트, 질문, 정답, 조각, 최종 메시지, Firebase 설정)
- `site/` — 배포할 폴더 (이 폴더만 올림)
- `firestore.rules` — Firestore 보안 규칙
- `tools/build.mjs` — game.json 을 고친 뒤 꼭 실행: `node tools/build.mjs`

`site/config.js` 에는 정답과 코드가 해시로만 들어가서, 소스를 열어봐도 정답이 보이지 않습니다.

## Firebase 연결
1. https://console.firebase.google.com 에서 프로젝트 만들기
2. 빌드 → **Firestore Database** → 데이터베이스 만들기 (위치: asia-northeast3 서울, 프로덕션 모드)
3. Firestore → **규칙** 탭 → `firestore.rules` 내용 전체 붙여넣기 → 게시
4. 프로젝트 설정(톱니바퀴) → 일반 → "내 앱"에서 웹 앱(</>) 추가 → 나오는 `projectId`, `apiKey` 를 복사
5. `game.json` 에 넣기:
   ```json
   "firebase": { "projectId": "내-프로젝트-id", "apiKey": "AIza..." },
   ```
6. `node tools/build.mjs` → 다시 배포

기록 보는 곳: Firestore Database → 데이터 → `teams` → `team1` … `team7` → `events`.
문서 하나 = 입력 하나 (type: login/attempt, mission: 몇 번째 미션, loc: 장소, input: 입력값, correct: 정답 여부, clientTime: 입력한 시각, device: 기기).
문서 이름이 `시각_기기_순번` 이라 시간순으로 정렬됩니다.

apiKey 는 공개되어도 괜찮은 값입니다 (Firebase 웹 앱은 원래 공개함). 보안 규칙 때문에 참가자 기기는 기록을 **추가만** 할 수 있고 다른 팀 기록을 읽거나 고칠 수 없습니다.

## 배포 (https 필요)
`site/` 폴더를 GitHub Pages 나 Netlify Drop(app.netlify.com/drop 에 폴더를 끌어다 놓기) 등에 올립니다.

## 와이파이가 없을 때
- **출발 전 와이파이가 되는 곳에서 사이트를 한 번 열어야 합니다.** 로그인 화면에 "✓ 오프라인 준비 완료"가 뜨면 그때부터는 인터넷 없이 끝까지 진행됩니다. (홈 화면에 추가하면 더 안정적)
- 모든 입력(오답 포함)은 입력하는 순간 **기기에 먼저 저장**되고 그 시각이 기록됩니다. 인터넷이 잡히면 자동으로 Firebase 에 전송되고, 같은 기록이 두 번 가도 한 번만 저장됩니다.
- 화면 아래에 "전송 대기 N건" / "기록 모두 전송됨"이 표시됩니다.
- 끝까지 전송이 안 되면: 최종 화면의 기록표를 확인하세요. 인터넷이 잡히는 곳에서 사이트를 다시 열면 남은 기록이 전송됩니다.
- 사이트를 닫거나 새로고침해도 진행 상태는 그대로 유지됩니다. (단, 사생활 보호/시크릿 모드는 사용 금지)
