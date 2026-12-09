# AGENTS.md

RObY(로비) 로컬 백엔드 저장소다. AI 작업자는 이 파일을 가장 먼저 읽는다. 사람도 같은 규칙을 따른다.

## 한눈에

- Windows PC 앱 RObY의 로컬 백엔드. 호출 순서: React 화면 → Electron preload/IPC → Electron Main → 이 NestJS(`127.0.0.1`, 무작위 포트).
- NestJS 12(ESM) + TypeScript 6 strict + better-sqlite3(ORM 없음) + Vitest. Node 24.
- 개인정보는 칸 단위 AES-256-GCM으로 암호화해 SQLite에 저장한다.
- 기반 코드(공통 코드, 마이그레이션, 전역 서비스, 시작·종료)는 이미 있다. 기능은 44개에 화면 구현 중 보충한 4개(B-09~B-11, G-07)를 더해 48개다.

## 명령

| 명령 | 하는 일 |
| --- | --- |
| `npm ci` | 설치 |
| `npm run check` | 타입 검사 + lint(포맷 검사 포함) + 단위 시험 + HTTP 시험. **커밋 전 필수** |
| `npm run format` | 포맷 자동 정리 (쌍따옴표, 세미콜론, 공백) |
| `npm run start:local` | 빌드 후 로컬 실행. 주소와 세션 토큰을 출력한다 |

## 문서 (읽는 순서)

1. `tasks/<ID>.md`: 지금 만들 기능의 계획. 파일, DTO, 처리 순서, 시험, 체크리스트가 있다
2. `docs/api/<ID>.md`: 요청·응답·상태 코드 계약
3. `docs/plan/01-nest-design.md`, `docs/plan/02-common-code.md`: 모든 기능의 공통 규칙
4. `docs/plan/03-open-issues.md`: 아직 정하지 못한 것과 임시로 정한 값

전체 목록은 `tasks/README.md`(진행 상태)와 `docs/api/README.md`(API 44개)에 있다.

## 기준이 서로 다를 때

- 요청·응답·상태 코드는 API 명세(`docs/api`)를 따른다. 처리 방식은 작업 계획(`tasks`)을 따른다. 둘이 다르면 **멈추고 사람에게 묻는다**.
- 예외로 D-02 누락 확인은 DB(`form_requirements`) 기준이다.
- DB는 `src/db/migrations`의 001(팀원 원본)과 002(추가 제안)다. 명세에 맞추려고 001을 고치지 않는다.
- 명세에 없는 값은 `docs/plan/03-open-issues.md`의 "임의로 정한 값" 표를 쓴다. 표에도 없으면 묻는다.

## 하지 않는 것

- 공통 코드(`src/common`, `src/core`, `src/configure-app.ts`, `src/main.ts`)와 마이그레이션(`src/db/migrations`)을 고치지 않는다. 필요하면 멈추고 이유를 알린다.
- 개인정보 값, 비밀번호, 토큰, 메일 본문을 로그, 예외 메시지, 감사 기록, 시험 이름에 넣지 않는다.
- ORM, 외부 telemetry(`@nestjs/observe` 등), CORS, `0.0.0.0` listen을 쓰지 않는다.
- 실제 네트워크(AI, Google, HTTP, DNS)를 부르는 시험을 두지 않는다. 가짜로 바꾼다.
- 실제 사람의 자료를 쓰지 않는다. 시험과 시연은 가상 인물 "김로비"만 쓴다.
- 계획의 "하지 않을 것"이나 요청하지 않은 기능을 만들지 않는다.
- master에 직접 push하지 않는다.

## 기능 하나를 만드는 순서

1. `git switch master && git pull` 후 `git switch -c feat/<기능ID 소문자>` (예: `feat/g-03`)
2. `tasks/<ID>.md`와 `docs/api/<ID>.md`를 읽는다. "먼저 끝낼 것"이 master에 없으면 멈추고 알린다.
3. 계획의 "시험"을 먼저 쓰고 실패를 확인한 뒤 커밋한다. `Test: <ID> 시험 추가`. 아직 경로가 없어 401·400 시험도 404로 실패하는 것은 정상이다.
4. 구현하고 `npm run check`가 통과하면 커밋한다. `Feat: <ID> <기능 이름> 구현`
5. `tasks/README.md`에서 그 기능의 상태를 `완료`로 바꿔 커밋하고 PR을 올린다. PR 템플릿을 채운다. (`완료`는 "master에 합쳐짐"이라는 뜻이라, PR에서 미리 바꿔 두면 합쳐질 때 맞아진다.)
6. 끝나면 보고한다: 바꾼 파일, `npm run check` 결과, 계획과 다르게 한 점, 확인하지 못한 점. 실행하지 못한 검사는 통과로 적지 않는다.

## 코드 규칙 (Nest·DB)

- ESM이다. 상대 경로 import 끝에 `.js`를 붙인다. `__dirname` 대신 `import.meta.dirname`.
- 생성자 주입은 항상 `@Inject(클래스)`를 쓴다. Vitest 변환기가 타입 메타데이터를 내지 않는다.
- Controller는 경로·DTO·상태 코드만, Service는 업무 규칙과 트랜잭션, Repository는 SQL과 암호화 변환을 맡는다. SQL 값은 항상 `?` 바인딩.
- 다른 모듈의 Repository를 직접 쓰지 않고 그 모듈의 Service를 부른다. 서로 부르는 고리는 `AfterCommit`으로 끊는다.
  - 예외: 그 모듈이 아직 없고 **읽기만** 하면 자기 Repository에서 SQL로 읽어도 된다. 그 메서드 주석에 "OOModule이 생기면 Service 호출로 바꾼다"를 남긴다.
- `tasks`의 "만들거나 고칠 파일"은 최소 목록이다. `*.module.ts`, `*.repository.ts`, `dto/` 파일은 필요하면 더 만든다.
- 새 모듈은 `src/app.module.ts`에 import 문 한 줄과 imports 배열 한 줄만 더한다. 그 파일의 다른 부분은 고치지 않는다.
- 쿼리가 없는 GET도 빈 Query DTO(`@Query() _query: 빈클래스`)를 받아, 정의되지 않은 쿼리를 400으로 막는다. A-01이 예시다.
- `Db.tx` 안에서는 `await`, 네트워크, 파일 입출력을 하지 않는다.
- 시각은 `Clock.now()`(초 단위 UTC)만 쓴다. `Date.now()`를 직접 쓰지 않는다.
- 오류는 `new ApiError(상태, "코드", "한국어 메시지")`. 코드는 명세의 Status 표를 따른다.
- 명세의 사용자가 "앱 세션"인 API에만 `@AllowLocked()`를 붙인다. 기본값은 세션 + 잠금 해제다.
- API ID는 `toApiId`/`fromApiId`(`src/common/ids.ts`)로 바꾼다. DB 행 번호를 내보내지 않는다. `ExecutionCommand.approvalId`에는 UUID를 넣는다.
- 자료를 바꾸면 같은 트랜잭션에서 `ApprovalInvalidator.invalidate`를 부른다. D-03, H-01, H-03, H-04는 `ExecutionService.execute`를 거친다.
- Response 타입은 모듈의 `responses.ts`에 `interface`로 둔다. 명세의 Nullable이 Y면 `| null`.

## 시험 규칙

- 단위 시험은 코드 옆 `*.spec.ts`, HTTP 시험은 `test/<기능ID 소문자>.e2e-spec.ts`.
- HTTP 시험은 `test/support/test-app.ts`의 `createTestApp()`을 쓴다. 임시 파일 DB, 고정 시각(`FixedClock`), `unlock()`을 준다.
- 기능마다 확인한다: 세션 없음 401, 잠금 423(해당 API), 정의되지 않은 필드 400, 명세 예시와 같은 응답 구조.
- mock은 `vi.fn()`.

## 팀 컨벤션

자세한 내용은 `docs/conventions/`에 있다.

- **코드**: 쌍따옴표, 세미콜론, 변수·함수는 camelCase, 클래스는 PascalCase, 한 줄에 한 문장, 연산자·콤마 뒤 공백, 주석은 설명하는 코드와 같은 들여쓰기. 이름 규칙 말고는 Prettier가 맞춘다(`npm run format`).
- **커밋**: `유형: 한글 제목`. 유형은 Feat, Fix, Docs, Style, Refactor, Test, Chore, Design, Comment, Rename, Remove, !HOTFIX, !BREAKING CHANGE. 제목은 50자 이내, 끝에 마침표 없음. 본문은 빈 줄 뒤에 무엇을 왜 바꿨는지 쓰고, 여러 개면 `- `로 나눈다. 한 커밋에는 한 가지만.
- **브랜치**: master 하나와 작업 브랜치. 소문자, `접두사/단어-단어`. 예: `feat/g-03`, `fix/vault-unlock-retry`, `docs/api-g-03`.

## 멈추고 물어볼 때

- 명세와 계획이 다를 때
- 공통 코드나 마이그레이션을 고쳐야 할 때
- "먼저 끝낼 것"이 master에 없을 때
- 명세에도 03 보완점에도 없는 값을 정해야 할 때

## NestJS 참고

Nest 12 문서 목록: https://docs.nestjs.com/llms.txt. `.agents/skills`와 `.claude/skills`에 Nest 공식 스킬이 있다. 스킬과 이 파일이 다르면 이 파일을 따른다. 예를 들어 TypeORM 같은 ORM은 쓰지 않는다.
