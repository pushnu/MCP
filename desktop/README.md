# RObY 데스크톱 (Electron + React)

Figma "RObY — 데스크톱 UI"의 `구현 화면` 페이지를 옮긴 화면이다.
Figma에 없는 화면(개인정보 항목, 메일·공지 직접 넣기, ICS 가져오기, 서류 준비·초안, 알림, 일정 수정·변경·취소 반영, 문서 정보·버전 이력)은 같은 카드·버튼·승인 모양으로 만들었다.
호출 순서: React 화면 → preload(`window.roby`) → Electron Main → NestJS 백엔드(`127.0.0.1`, 무작위 포트).

- 화면은 세션 토큰과 포트를 모른다. Main이 백엔드를 자식 프로세스로 띄우고, 토큰을 표준 입력으로 넘기고, 요청마다 붙인다.
- Main은 화면 요청의 method·경로·query를 검사한다(`electron/request-guard.ts`).
- Google 로그인 주소(`https://accounts.google.com`)만 기본 브라우저로 연다.
- 파일은 Main이 OS 대화상자로 고르고 읽거나 쓴다. 화면은 경로를 모른다(문서 추가·새 버전, 원문 파일, ICS 파일, 문서·초안 내보내기).

## 실행

백엔드를 먼저 빌드한다(저장소 루트).

```bash
npm ci
npm run build
```

그다음 이 폴더에서:

```bash
npm ci
npm run dev     # Vite 개발 서버 + Electron
npm start       # 빌드 후 Electron
```

Node를 따로 설치하지 않는다. Main은 Electron 실행 파일을 `ELECTRON_RUN_AS_NODE=1`로 한 번 더 띄워 그 안의 Node(Electron 45 = Node 24)로 백엔드를 돌린다.
better-sqlite3는 N-API 미리 빌드 파일이라 Electron 안에서도 다시 빌드하지 않고 열린다(`electron/launch.ts`).

| 환경 변수 | 기본값 | 뜻 |
| --- | --- | --- |
| `ROBY_NODE_PATH` | (없음: Electron 내장 Node) | 다른 Node로 백엔드를 띄울 때 |
| `ROBY_BACKEND_ENTRY` | 개발: `../dist/main.js`, 설치본: `resources/backend/dist/main.js` | 백엔드 진입 파일 |
| `ROBY_DB_PATH` | `%APPDATA%/RObY/roby.db` | 백엔드 DB 위치. 시연·시험할 때 임시 경로로 바꾼다 |

## 설치 파일 만들기

```bash
npm run package:win      # release/RObY-Setup-<버전>.exe (Windows에서)
npm run package:linux    # release/linux-unpacked (개발 PC에서 실행 확인용)
npm run smoke:package -- release/win-unpacked/roby.exe   # 설치본 안의 백엔드가 응답하는지
npm run smoke:window -- release/win-unpacked/roby.exe   # 설치본 창을 띄워 보관함 만들기·화면 이동·잠금 해제(스크린샷: release/smoke-window)
```

1. 화면·Main을 빌드한다(`npm run build`).
2. `scripts/stage-backend.mjs`가 저장소 루트의 백엔드를 빌드하고, 빌드 결과와 운영 의존성을 `build/backend`에 모은다. better-sqlite3는 대상 플랫폼 파일만 남긴다. 네트워크를 쓰지 않는다.
3. electron-builder(`electron-builder.yml`)가 화면·Main은 `app.asar`에, 백엔드는 `resources/backend`에 넣는다.

- Windows 설치 파일(NSIS)은 Windows에서 만든다. Linux에서 만들려면 wine이 필요하다. CI의 `package` 작업이 `windows-latest`에서 만들어 artifact로 올린다.
- 코드 서명 인증서가 아직 없어 서명하지 않는다(`signExecutable: false`). exe 아이콘·버전 정보는 넣는다. Windows SmartScreen 경고가 뜰 수 있다.
- 앱 아이콘 원본은 `build-resources/icon.svg`(글자를 경로로 바꾼 것)다. `icon.png`(1024px)·`icon.ico`(16~256px)는 이 SVG를 그린 것이다.
- 자동 업데이트는 쓰지 않는다(`publish: null`).

## 명령

| 명령 | 하는 일 |
| --- | --- |
| `npm run check` | 타입 검사 + 포맷·lint + 시험. 커밋 전 필수 |
| `npm run format` | 포맷 정리 |
| `npm run package:win` / `package:linux` | 설치 파일 만들기(위 참고) |

시험 파일은 `*.test.ts(x)`다(루트 Vitest의 `*.spec.ts`와 겹치지 않게). 화면 시험은 가짜 `window.roby`(`src/renderer/test/fake-bridge.ts`)를 쓰고 실제 네트워크를 부르지 않는다.
