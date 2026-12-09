# RObY 데스크톱 (Electron + React)

Figma "RObY — 데스크톱 UI"의 `구현 화면` 페이지를 옮긴 화면이다.
호출 순서: React 화면 → preload(`window.roby`) → Electron Main → NestJS 백엔드(`127.0.0.1`, 무작위 포트).

- 화면은 세션 토큰과 포트를 모른다. Main이 백엔드를 자식 프로세스로 띄우고, 토큰을 표준 입력으로 넘기고, 요청마다 붙인다.
- Main은 화면 요청의 method·경로·query를 검사한다(`electron/request-guard.ts`).
- Google 로그인 주소(`https://accounts.google.com`)만 기본 브라우저로 연다.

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

| 환경 변수 | 기본값 | 뜻 |
| --- | --- | --- |
| `ROBY_NODE_PATH` | `node` | 백엔드를 실행할 Node 24. Electron 내장 Node는 better-sqlite3 ABI가 달라 쓰지 않는다 |
| `ROBY_BACKEND_ENTRY` | `../dist/main.js` | 백엔드 진입 파일 |

## 명령

| 명령 | 하는 일 |
| --- | --- |
| `npm run check` | 타입 검사 + 포맷·lint + 시험. 커밋 전 필수 |
| `npm run format` | 포맷 정리 |

시험 파일은 `*.test.ts(x)`다(루트 Vitest의 `*.spec.ts`와 겹치지 않게). 화면 시험은 가짜 `window.roby`(`src/renderer/test/fake-bridge.ts`)를 쓰고 실제 네트워크를 부르지 않는다.
