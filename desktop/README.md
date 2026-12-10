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

## 사용자가 하는 일

설치본을 받은 사용자는 아래만 한다. 환경 변수나 Google Cloud 설정은 하지 않는다.

1. RObY 설치 파일을 실행한다.
2. [Ollama](https://ollama.com)를 설치한다(AI 분석용, 한 번만). AI 모델은 처음 분석할 때 RObY가 Ollama로 자동으로 받는다(수 GB, 몇 분).
3. RObY 설정 화면에서 **Google 연결**을 누르고 자기 Google 계정으로 로그인한다.

이렇게 되려면 배포하는 쪽이 아래 "Google 연결 설정"의 클라이언트를 하나 만들어 설치본에 넣어야 한다.

## Google 연결 설정

Gmail·캘린더 읽기(F-01~F-06, G-02)는 Google Cloud의 데스크톱 앱 OAuth 클라이언트가 있어야 켜진다. 클라이언트는 배포하는 쪽이 **하나만** 만들어 설치본에 넣는다. 사용자는 자기 계정으로 로그인만 한다. 값은 화면에서 받지 않는다.

1. Google Cloud 콘솔에서 프로젝트를 고르고 **API 및 서비스 → 라이브러리**에서 **Gmail API**와 **Google Calendar API**를 사용으로 바꾼다. 꺼져 있으면 연결은 되지만 읽기가 502로 실패한다.
2. **Google 인증 플랫폼 → 브랜딩**에서 앱 이름·지원 이메일·개발자 연락처를 넣는다. 로고와 도메인은 비워 둔다.
3. **대상**: 사용자 유형 외부, 게시 상태 테스트 중. **테스트 사용자**에 연결할 계정을 넣는다(최대 100명).
4. **데이터 액세스 → 범위 추가 또는 삭제**의 직접 추가 칸에 두 범위를 넣고 저장한다.
   - `https://www.googleapis.com/auth/gmail.readonly`
   - `https://www.googleapis.com/auth/calendar.readonly`
5. **클라이언트 → 클라이언트 만들기**에서 유형 **데스크톱 앱**으로 만든다. 리디렉션 주소는 넣지 않는다(`127.0.0.1` 되돌림 주소와 PKCE를 쓴다).
6. 설치본에 넣는다. GitHub 저장소 **Settings → Secrets and variables → Actions**에 `ROBY_GOOGLE_CLIENT_ID`·`ROBY_GOOGLE_CLIENT_SECRET`을 넣으면 CI의 `package`가 넣는다. 내 PC에서 만들 때는 그 두 환경 변수를 둔 터미널에서 `npm run package:win`을 한다. `scripts/stage-backend.mjs`가 `resources/backend/google-client.json`에 쓰고, Main이 켤 때 백엔드에 넘긴다(`electron/launch.ts`).
7. 아무나 연결하게 하려면 **대상 → 앱 게시**를 하고 Google 확인(심사)을 받는다. 그 전("테스트 중")에는 아래 제한이 있다.
   - 테스트 사용자로 넣은 계정(최대 100개)만 연결된다.
   - 갱신 토큰이 7일 뒤 만료된다. 설정 화면에서 다시 연결한다.
   - `calendar.readonly`는 민감 범위라 확인이 필요하다. `gmail.readonly`는 제한 범위라 확인과 함께 외부 보안 평가(CASA)를 받아야 한다.

| 환경 변수 | 필요 | 뜻 |
| --- | --- | --- |
| `ROBY_GOOGLE_CLIENT_ID` | 설치본을 만들 때 | 없으면 Google 연결이 꺼진 설치본이 된다(연결 시 409 `GOOGLE_CLIENT_NOT_CONFIGURED`). 실행하는 PC에 두면 설치본 값 대신 이것을 쓴다(개발용) |
| `ROBY_GOOGLE_CLIENT_SECRET` | 선택 | 데스크톱 클라이언트의 보안 비밀번호. 없으면 PKCE만 쓴다 |

- 데스크톱 앱 클라이언트 값은 설치본 안에 들어가 비밀이 될 수 없다(Google 설치형 앱 안내와 같다). 계정 보호는 PKCE와 사용자의 로그인·동의로 한다.
- 그래도 저장소·이슈·채팅에는 올리지 않는다. 받은 토큰은 보관함 안에 암호화해 저장한다.

## AI 분석 설정 (Ollama)

메일·공지에서 일정과 요구 사항을 찾는 분석(C-03~C-05)은 이 PC에서 도는 [Ollama](https://ollama.com)로 한다. 무료이고, 보낼 내용이 PC 밖으로 나가지 않는다.

1. Ollama를 설치하고 켠다(설치하면 `http://127.0.0.1:11434`에서 기다린다).
2. 모델은 RObY가 고른다. RAM 12GB 이상이면 `qwen3:8b`, 아니면 `qwen3:4b`(`electron/launch.ts`). 모델이 없으면 첫 분석이 "AI 호출에 실패했습니다"로 끝나고, 그동안 RObY가 Ollama에 모델 받기를 맡긴다. 몇 분 뒤 다시 하면 된다. 미리 받아 두려면 `ollama pull qwen3:8b`.

| 환경 변수 | 필요 | 뜻 |
| --- | --- | --- |
| `ROBY_OLLAMA_MODEL` | 선택 | 다른 Ollama 모델을 쓸 때. 백엔드만 따로 띄우면(`npm run start:local`) 이것이 없을 때 AI 분석이 꺼진다(A-01 `ai.configured` false) |
| `ROBY_OLLAMA_URL` | 선택 | 기본 `http://127.0.0.1:11434`. 이 PC 주소(`127.0.0.1`·`localhost`·`[::1]`)만 받고, 다른 주소면 꺼진 것으로 본다 |

- 응답은 300초까지 기다린다. CPU만 쓰면 qwen3:8b로 공지 한 건에 2~3분 걸린다.
- 내장 GPU(Intel Arc, AMD Radeon)가 있으면 켜서 빠르게 한다(16GB 노트북 Intel Arc 130V에서 약 40~80초). 사용자 환경 변수를 넣고 Ollama를 끝냈다가 다시 켠 뒤 `ollama ps`의 PROCESSOR가 `GPU`인지 본다.

```powershell
setx OLLAMA_VULKAN 1
setx OLLAMA_IGPU_ENABLE 1
```

- "AI 호출에 실패했습니다"(AI_PROVIDER_ERROR)면 Ollama가 켜져 있는지, 모델을 받는 중인지(`ollama list`) 본다.
- "AI 응답을 해석하지 못했습니다"(AI_RESPONSE_INVALID)가 자주 나오면 더 큰 모델로 바꾼다.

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
