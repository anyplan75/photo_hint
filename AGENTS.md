# 여기야 여기 (photo_hint) — 에이전트 안내

촬영 지점과 시선을 지도 위에서 시뮬레이션하고 추천하는 사진 촬영 도우미입니다.
Vite + React(TypeScript) 웹(GitHub Pages `/photo_hint/`) + Capacitor iOS 셸 + 맥 셸, Firebase(Firestore)를 씁니다.

## 먼저 읽을 것

- `전체구조안내서.md` — 구조·Firebase·암호 이름·다시 실행 순서의 원본. 이 파일과 다르면 안내서가 맞습니다.

## 실행·검사

```bash
npm install
npm run dev       # 브라우저 확인
npm run build     # tsc --noEmit + vite build — PR 전에 통과
npm run check     # 계산 검사 스크립트
npm run build:ios / npm run build:mac   # 앱에 화면을 구울 때만
```

## 전역 앱 보호 및 아키텍처 절대 규칙

- **Gemini는 서버만.** 클라이언트·`VITE_*`·GitHub Pages 빌드에 Gemini API 키를 넣지 않습니다. Cloud Functions 시크릿 이름만 `GEMINI_API_KEY`입니다. AI 시스템 프롬프트도 `functions/`에만 둡니다.
- **지도 공개 토큰**은 `VITE_MAPBOX_ACCESS_TOKEN`(`pk.`만)을 빌드 환경에 둡니다. Mapbox 로고·attribution을 숨기지 않습니다.
- **Firebase 웹 설정**은 공개 성격이나 App Check·Firestore 규칙으로 보호합니다. App Check 사이트 키 이름은 `VITE_FIREBASE_APPCHECK_SITE_KEY`입니다.
- **핵심 과금·영수증 검증·AI 일정 차감**은 Cloud Functions에서만 신뢰합니다. 클라이언트 held/잔액 조작을 진실로 쓰지 않습니다.
- **배포 빌드**는 소스맵 비활성·최소화·`console`/`debugger` 제거를 유지합니다(`vite.config.ts`).
- **라이선스**는 루트 `LICENSE`·`NOTICE`를 따릅니다. GPL 계열 의존성을 새로 넣기 전에 `license-checker`로 확인합니다.
- **프리셋·랭킹 정책(공개 데이터):** 제주 `JEJU_SPOTS`·장면 점수·천문 창 계산은 OSM/천문 기반 **공개·오프라인 폴백**으로 클라이언트에 둘 수 있습니다. AI 프롬프트·과금·영수증·Gemini 키는 서버만. 가중치·카피 등 비공개 IP를 새로 넣을 때는 Functions로 옮깁니다.
- 설정 화면에 비밀 키를 붙여 넣는 칸을 만들지 않습니다. 비밀 **값**은 코드·문서·로그·커밋에 쓰지 않고 **이름만** 적습니다.

## 꼭 지킬 것

- `main`에 합치면 GitHub Pages 웹이 자동으로 갱신됩니다. `main`에는 확인한 변경만 합칩니다.
- 카메라 안내 문장, 맥 창 크기 등 앱에 구워지는 변경은 웹 배포만으로는 설치된 앱에 반영되지 않습니다. 새 빌드가 필요합니다.
- 안드로이드 앱은 없습니다. 빌드 결과(`dist/`, `EXE/`, `android/`)는 커밋하지 않습니다. `ios/App/App/public`에 토큰이 섞인 번들을 커밋하지 않습니다.
- Xcode 빌드와 서명은 Mac에서만 됩니다. Linux 환경(예: Devin 기본 VM)에서는 코드 수정과 텍스트 검사까지만 하고, 빌드 확인은 Mac에서 합니다.

## 작업 방식 (Cursor·Devin 공통)

- 이 저장소는 Cursor와 Devin이 번갈아 작업합니다. 둘 다 이 파일 → `전체구조안내서.md` → `작업인계.md` → `작업일지.md` 맨 위 항목 순서로 읽고 시작합니다.
- 시작 전에 `git status`와 현재 브랜치를 확인합니다. 커밋하지 않은 변경은 사용자 작업일 수 있으니 지우거나 덮어쓰지 않습니다.
- 새 작업은 최신 `main`에서 새 브랜치로 합니다. Cursor는 `cursor/<짧은-설명>-<4자리>`, Devin은 `devin/<짧은-설명>`을 씁니다. 끝나면 PR로 `main`에 합칩니다.
- `main`에 강제 푸시하지 않고, 히스토리를 다시 쓰지 않습니다.
- 커밋 메시지는 무엇이 바뀌는지 한 문장으로 씁니다.
- 파일은 필요한 부분만 고칩니다. 파일 전체를 자리표시자나 `…` 생략으로 다시 쓰지 않습니다.
- 비밀 값(키, 비밀번호, 토큰, 서버 주소)은 코드·문서·커밋·로그에 쓰지 않습니다. 이름만 적습니다.
- 구조, 실행 명령, 데이터 경로, 주의사항이 바뀌면 같은 PR에서 `전체구조안내서.md`도 고칩니다. 이 파일(AGENTS.md)에는 요약과 규칙만 둡니다.
- 작업을 마치거나 멈출 때 `작업일지.md` 맨 위에 항목을 하나 추가하고(날짜·작성자 Cursor/Devin·기기·브랜치·한 일·다음 할 일), `작업인계.md`의 진행 중·다음 할 일을 갱신합니다. 두 파일은 커밋해서 GitHub에도 올립니다.
- 기본 작업 기기는 맥미니(`juns-macmini`, Tailscale)입니다. 맥북에서는 Cursor Remote-SSH로 맥미니 폴더를 열고, Devin은 클라우드에서 Tailscale SSH로 맥미니에 접속합니다.

## 실행 파일 (EXE 폴더)
- 만든 설치·실행 파일은 `EXE/<기기>/`에 둡니다. 기기 폴더: `맥`, `아이폰`, `안드로이드`, `웹`(발행주소.txt)
- 파일 이름: `<앱이름>-<기기>-<버전>[-빌드N][-아키텍처].<확장자>` (예: `여기야여기-아이폰-1.0-빌드1.ipa`)
- 예전 버전은 지우지 않고 같이 둡니다. 새 버전을 만들면 버전·빌드 번호를 올려 새 이름으로 넣습니다.
- `EXE/`는 git에 올리지 않습니다(이 Mac의 `.git/info/exclude`와 `.cursorignore`로 제외). Cursor·Devin 모두 소스로 읽거나 고치지 않습니다.
