# RObY(로비) 백엔드

메일·공지에서 할 일과 일정을 찾아 서류 초안과 로컬 캘린더 등록을 돕는 Windows PC 앱 **RObY**의 로컬 백엔드다. 개인정보는 PC 안의 SQLite에 칸 단위로 암호화해 둔다.

- NestJS 12 + TypeScript + better-sqlite3 + Vitest, Node 24
- 화면(React·Electron)은 이 서버를 `127.0.0.1`의 무작위 포트로 부른다. 모든 요청에 `Authorization: Bearer <세션 토큰>`이 필요하다.

## 빠른 시작

```bash
npm ci
npm run check        # 타입 검사 + lint + 시험 전체
npm run start:local  # 빌드 후 실행. 주소와 토큰이 출력된다
```

`start:local`은 Electron 대신 세션 토큰을 만들어 넘기고, DB는 `data/local.db`(git에 올라가지 않음)에 만든다. 출력된 주소와 토큰으로 화면이나 curl에서 호출할 수 있다.

```text
RObY 백엔드 준비됨
  주소:  http://127.0.0.1:54052/api
  토큰:  3f9c…
```

현재 마스터에 구현된 기능 API는 앱 상태 조회(A-01)입니다. 나머지 API의 진행 상태는 [작업 목록](tasks/README.md)에서 확인할 수 있습니다.

## 프론트엔드

`frontend/`에 React·Electron 앱이 있습니다. 처음 실행하는 방법, 화면에서 테스트할 수 있는 기능, 각 화면에 필요한 API는 [프론트엔드 README](frontend/README.md)에 있습니다. GitHub Actions는 저장소 루트에서 백엔드를, `frontend/`에서 프론트를 검사한 뒤 A-01을 실제 로컬 서버에 호출합니다.

## 폴더

```text
AGENTS.md            AI·사람 공통 작업 규칙 (먼저 읽기)
tasks/               기능 44개의 작업 계획과 진행 상태
docs/api/            API 명세 (요청·응답·상태 코드)
docs/plan/           공통 설계, 공통 코드 기준, 보완점
docs/db/             DB 담당에게 확인할 변경 요청
docs/conventions/    코드·커밋·브랜치 컨벤션
src/common, src/core 공통 코드 (기능 작업에서 고치지 않음)
src/db/migrations    001 팀원 스키마, 002 추가 제안
test/                HTTP 시험과 시험 도구
```

## 함께 일하는 법

1. [tasks/README.md](tasks/README.md)에서 기능을 고르고 팀 채팅에 알린다.
2. `git switch -c feat/<기능ID 소문자>` (예: `feat/g-03`)
3. AI에게 `tasks/G-03.md 를 구현해줘`라고 하거나 직접 구현한다. 규칙은 [AGENTS.md](AGENTS.md).
4. `npm run check` 통과 후 PR. 커밋 메시지는 [커밋 컨벤션](docs/conventions/commit.md)을 따른다.

처음 한 번 커밋 템플릿을 등록해 두면 편하다.

```bash
git config commit.template .gitmessage
```