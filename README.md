# RObY(로비)

메일·공지에서 할 일과 일정을 찾아 **서류 초안 작성**과 **캘린더 등록**을 돕는 Windows PC 앱이다.
개인정보와 문서는 PC 안의 SQLite에 칸 단위로 암호화해 두고, AI 분석도 이 PC에서 도는 Ollama로 해서 원문이 PC 밖으로 나가지 않는다.

- **설치 파일**: [Releases](https://github.com/pushnu/MCP/releases/latest)의 `RObY-Setup-<버전>.exe`
- **기능 48개 모두 완료**: [tasks/README.md](tasks/README.md)

## 쓰는 법 (사용자)

1. [Releases](https://github.com/pushnu/MCP/releases/latest)에서 `RObY-Setup-<버전>.exe`를 받아 설치한다. 코드 서명이 아직 없어 Windows가 경고하면 **추가 정보 → 실행**을 누른다.
2. [Ollama](https://ollama.com)를 설치한다(AI 분석용, 한 번만). AI 모델은 처음 분석할 때 RObY가 자동으로 받는다(수 GB, 몇 분).
3. RObY를 켜고 보관함 비밀번호를 정한다. 비밀번호를 잊으면 자료를 열 수 없다.
4. **설정 → Google 연결**에서 자기 Google 계정으로 로그인한다(Gmail·캘린더 읽기).

> Google 앱이 아직 "테스트 중"이라 Google Cloud 동의 화면의 **테스트 사용자**에 등록된 계정만 연결된다. 연결은 7일마다 다시 해야 한다. 자세한 것은 [desktop/README.md](desktop/README.md#google-연결-설정).

## 할 수 있는 것

| 묶음 | 하는 일 |
| --- | --- |
| A. 앱·보관함 | 비밀번호로 잠그는 암호화 보관함, 자동 잠금 |
| B. 개인정보 보관 | 이름·연락처 같은 항목과 신분증·증명서 같은 문서를 암호화해 보관 |
| C. 출처·요청 분석 | 메일·공지를 붙여넣거나 파일로 넣고, 보낼 내용을 확인한 뒤 AI로 일정·요구 서류 찾기 |
| D. 서류 준비·작성 | 빠진 정보 확인, 보관한 자료로 서류 초안 채우기, DOCX 내보내기 |
| E. 승인 | 자료를 바꾸거나 내보내기 전에 사용자 승인 받기 |
| F. Google 연결·메일 | Gmail 검색·가져오기(읽기 전용) |
| G. 일정 수집·후보 | Google 캘린더·ICS 파일·URL 가져오기, 일정 후보 검토·수정·충돌 확인 |
| H. 일정 등록·변경 | 승인한 후보를 로컬 캘린더에 등록, 기존 일정 변경·삭제 |
| I. 알림·기록 | 알림, 실행 기록(감사 로그) |

API 44개(+보충 4개) 명세는 [docs/api/README.md](docs/api/README.md)에 있다.

## 구조

```text
React 화면 ─ preload/IPC ─ Electron Main ─ HTTP(127.0.0.1, 무작위 포트, 세션 토큰) ─ NestJS 백엔드 ─ SQLite(칸 단위 AES-256-GCM)
                                                                                      └─ Ollama(이 PC, 127.0.0.1:11434)
```

- **백엔드** (이 폴더): NestJS 12(ESM) + TypeScript strict + better-sqlite3(ORM 없음) + Vitest, Node 24
- **데스크톱** ([desktop/](desktop/README.md)): Electron + React + Vite. 백엔드는 Electron 안의 Node로 띄운다(따로 Node 설치 없음).
- 화면은 세션 토큰·포트·파일 경로를 모른다. 백엔드는 `127.0.0.1`에서만 듣는다.

## 개발

```bash
npm ci
npm run check        # 타입 검사 + lint(포맷) + 단위 시험 + HTTP 시험. 커밋 전 필수
npm run start:local  # 백엔드만 빌드 후 실행. 주소와 세션 토큰을 출력한다(DB는 data/local.db)
```

앱으로 띄우거나 설치 파일을 만드는 법, AI·Google 설정은 [desktop/README.md](desktop/README.md)에 있다.

```bash
npm run build && cd desktop && npm ci && npm start
```

`master`에 PR이 올라오거나 합쳐지면 CI(`.github/workflows/check.yml`)가 백엔드·데스크톱 검사를 하고, Windows 설치 파일을 만들어 실제로 켜 본다. 설치 파일은 그 실행의 `roby-windows-setup` 아티팩트(7일)로 남는다.

## 폴더

```text
AGENTS.md            AI·사람 공통 작업 규칙 (먼저 읽기)
src/                 백엔드. src/common·src/core는 공통 코드, src/db/migrations는 DB 스키마
test/                HTTP 시험과 시험 도구
desktop/             Electron 앱(화면·Main·설치 파일)
tasks/               기능별 작업 계획과 진행 상태
docs/api/            API 명세 (요청·응답·상태 코드)
docs/plan/           공통 설계, 공통 코드 기준, 보완점(정하지 못한 것과 임시로 정한 값)
docs/db/             DB 담당에게 확인할 변경 요청
docs/conventions/    코드·커밋·브랜치 컨벤션
assets/templates/    서류 양식
```

## 함께 일하는 법

1. 규칙은 [AGENTS.md](AGENTS.md)를 따른다. 기준이 서로 다르면 멈추고 묻는다.
2. `master`에서 `git switch -c <유형>/<이름>` (예: `feat/g-03`, `fix/vault-unlock-retry`). `master`에 직접 push하지 않는다.
3. `npm run check`(데스크톱을 고쳤으면 `desktop`에서도) 통과 후 PR을 올리고 템플릿을 채운다. CI 세 검사(`check`·`desktop`·`package`)가 통과하면 merge commit으로 합치고 브랜치를 지운다.
4. 커밋 메시지는 [커밋 컨벤션](docs/conventions/commit.md)을 따른다. 템플릿을 한 번 등록해 두면 편하다.

```bash
git config commit.template .gitmessage
```

시험과 시연에는 가상 인물 "김로비"만 쓴다. 실제 사람의 자료, 토큰, Google 클라이언트 값은 저장소·이슈·채팅에 올리지 않는다.
