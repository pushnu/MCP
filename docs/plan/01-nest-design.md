# 01 Nest 공통 설계

모든 기능이 따르는 NestJS 구조와 규칙이다. 기능별 계획은 이 문서를 되풀이하지 않는다.

## 1. 스택과 버전

| 구분 | 선택 | 비고 |
| --- | --- | --- |
| 실행 환경 | Node.js 24 | Electron에 넣을 때 다시 확인 |
| 프레임워크 | NestJS 12 (Express) | 기본이 ESM. 상대 경로 import에 `.js` |
| 언어 | TypeScript 6, strict | Nest CLI 12가 만드는 기본값 |
| DB | better-sqlite3 13.2.0 | ORM 없이 Repository에서 SQL 작성. 팀원 SQL을 그대로 실행 |
| 암호화 | node:crypto | 칸 단위 AES-256-GCM, scrypt, HKDF, HMAC |
| 검증 | class-validator 0.15, class-transformer 0.5 | DTO |
| 시험 | Vitest, supertest | Nest CLI 12 기본값 |
| 시험 후 고를 것 | DOCX 채우기, PDF·EML·DOCX 글 추출, ICS 해석, MCP SDK, AI 제공자 | 기능별 계획의 시험을 통과하는 것으로 선택 |

## 2. 프로젝트 만들기 (기반 작업)

> **완료 (2026-12-03).** 아래는 기록용이다. 실제 결과는 저장소의 `src/`와 `package.json`을 본다.

```powershell
npx @nestjs/cli@12 new roby-backend --package-manager npm --strict
```

1. **`@nestjs/observe`와 `@nestjs/mau`를 지운다.** Nest 12 기본 생성물에 들어 있다. `observe`는 요청 추적 정보를 외부 서비스로 보내는 도구라 개인정보 앱에 둘 수 없다. `main.ts`·`app.module.ts`의 관련 코드와 `deploy` 스크립트도 지운다.
2. `better-sqlite3`, `class-validator`, `class-transformer`를 설치하고 개발 의존성에 `@types/better-sqlite3`, `@types/multer`를 넣는다. `tsconfig.json`의 `types`에 `multer`를 더한다.
3. [02 공통 코드 기준](02-common-code.md)의 파일을 그대로 만든다.
4. `src/db/migrations/001_local_vault_schema.sql`(팀원 SQL 사본)과 `002_api_alignment.sql`([DB 제안](../../src/db/migrations/002_api_alignment.sql))을 둔다. 빌드 결과에 함께 복사되게 한다.
5. 프로젝트는 OneDrive 밖(예: `C:\dev\roby-backend`)에 둔다. `node_modules`와 개발용 DB가 동기화되면 안 된다. DB 파일은 실행 때 사용자 앱 데이터 폴더에 만든다.

## 3. 폴더와 모듈

```text
src/
  main.ts  app.module.ts  configure-app.ts
  common/        오류, Guard, 검증, ID, 커서
  core/          Db, KeyStore, FieldCrypto, ExecutionService, CounterService, Clock
  system/        SystemModule          A-01
  vault/         VaultModule           A-02~04
  profile/       ProfileModule         B-01~03
  document-vault/ DocumentVaultModule  B-04~08
  source/        SourceModule          C-01~02
  analysis/      AnalysisModule        C-03~05
  document/      DocumentModule        D-01~05
  approval/      ApprovalModule        E-01~03
  connector/     ConnectorModule       F-01~04
  mail/          MailModule            F-05~06
  calendar-import/ CalendarImportModule G-01~02
  calendar/      CalendarModule        G-03~06, H-01~04
  notification/  NotificationModule    I-01~02
  audit/         AuditModule           I-03
  mcp/           McpModule             도구 5개 (API 완료 뒤)
```

- **Controller**: 경로, DTO, 상태 코드만. 업무 규칙을 두지 않는다.
- **Service**: 업무 규칙과 트랜잭션. 다른 모듈의 Repository를 직접 쓰지 않고 그 모듈의 Service를 부른다.
- **Repository**: SQL과 암호화 봉투의 변환. 값은 항상 `?` 바인딩으로 넣는다.
- `core`와 `AuditService`, `ApprovalInvalidator`, `NotificationService`는 전역 모듈로 제공한다.
- 모듈이 서로 부르는 고리(예: 개인정보 저장 → 누락 재계산 → 개인정보 조회)는 `forwardRef` 대신 **커밋 뒤 이벤트**로 끊는다. `core`에 `AfterCommit` 목록(콜백 등록)을 두고 DocumentModule이 `recheckOpen`을 등록한다. 아직 등록되지 않았으면 아무 일도 하지 않으므로 B를 D보다 먼저 만들 수 있다.

## 4. 시작과 종료

1. Electron Main이 무작위 32바이트 세션 토큰을 만들어 NestJS 자식 프로세스에 **표준 입력 첫 줄**로 준다. 환경 변수와 명령행은 다른 프로세스가 볼 수 있어 쓰지 않는다.
2. `Db.migrate([001, 002])` → 양식 파일 검사 → 진행 중이던 분석을 FAILED(INTERRUPTED)로 정리 → `listen(0, '127.0.0.1')`. 실제 포트는 표준 출력 한 줄(JSON)로 Electron에 알린다.
3. 마이그레이션 전에 DB 파일을 백업 API로 복사해 두고, 실패하면 시작하지 않는다. 자료를 지우고 다시 만드는 코드는 두지 않는다.
4. 종료 때 새 요청 중단 → A-04와 같은 잠금 처리 → DB 닫기.
5. CORS는 켜지 않는다. Nest 기본 로거로 요청 본문·쿼리·헤더를 남기지 않는다.

## 5. 인증·잠금

| 명세의 사용자 | Controller 표시 | API |
| --- | --- | --- |
| 앱 세션 + 잠금 해제 | 없음(기본값) | 35개 |
| 앱 세션 | `@AllowLocked()` | A-01~04, D-01, F-03, I-01, I-02 |
| Google 리디렉션 | `@NoSession() @AllowLocked()` | F-02 |

표시를 빠뜨리면 더 엄격한 쪽이 되도록 기본값을 '세션 + 잠금 해제'로 둔다.

## 6. 키와 암호화

- 비밀번호 → scrypt → KEK → DEK(무작위 32바이트)를 감싼다. 칸 암호화 키와 HMAC 키는 DEK에서 HKDF로 나눈다.
- DB를 여는 데는 키가 필요 없다. 그래서 잠금 중에도 상태·양식·연결·알림 종류를 읽을 수 있다.
- **평문으로 남는 것**: 일정 시각·시간대, 문서 종류·발급일·만료일·크기, 개인정보 항목의 종류와 유무, 각종 상태와 시각. 팀이 선택한 방식이며 화면·발표에서 'DB 전체가 암호화된다'고 설명하지 않는다.
- AAD는 `"표|public_id|버전|칸"`으로 통일한다. 다른 행·버전의 암호문을 옮겨 붙이면 열리지 않는다. 버전이 없는 표는 1을 쓴다. `personal_fields`는 public_id 대신 field_code, `source_blocks`는 `sourceId|블록키`를 쓴다.
- 여러 값은 한 봉투(JSON)로 묶어 암호화한다. 출처·메일 ID처럼 찾아야 하는 값은 HMAC으로 저장한다.

## 7. ID·시간·버전

- API ID는 `접두어_UUID`(예: `DOC_7f3a1c52-…`). 예외: `fieldId`는 field_code, `TPL_`·`FRQ_`는 행 번호. DB 행 번호는 API에 내보내지 않는다. SQLite는 마지막 행을 지우면 번호를 다시 쓰기 때문이다.
- 시스템 시각은 `Clock.now()`(초 단위 UTC)만 쓴다. 시험에서 시각을 고정하기 위해서다. '오늘'은 사용자 PC 시간대의 날짜다.
- 일정 변환은 `calendar/time.ts` 한 곳에서만 한다(H-02). DEADLINE·REMINDER는 DB에 `[t, t+60초)`로 저장하고 API에는 `end=null`로 준다.
- 개인정보는 `revision`, 문서는 `current_version`, 후보·일정은 `revision`으로 동시 수정을 막는다. UPDATE에 `WHERE revision = ?`를 넣고 변경 행 수를 확인한다.
- 후보의 `version_key`가 이미 있는 값과 같아지면(삭제 뒤 재수집, 내용이 예전으로 돌아감) 뒤에 `#r1`, `#r2`를 붙인다.

## 8. 트랜잭션

- better-sqlite3는 동기식이다. `Db.tx` 안에서 `await`·네트워크·파일 입출력을 하지 않는다. 네트워크 결과를 다 받은 뒤 트랜잭션을 연다.
- 네트워크를 기다리는 동안 자료가 바뀔 수 있으므로 저장 직전에 버전을 다시 확인한다.
- 커밋 뒤 작업(누락 재계산 등)의 실패는 원래 요청을 실패시키지 않는다.

## 9. 승인과 실행

- D-03, H-01, H-03, H-04는 반드시 `ExecutionService.execute`를 거친다. MCP 도구도 같은 Service 메서드를 부른다.
- 자료를 바꾸는 코드는 같은 트랜잭션에서 `ApprovalInvalidator.invalidate(종류, ID, 이유)`를 부른다: B-02·B-03(PROFILE_FIELD), B-07·B-08(DOCUMENT), G-05와 새 버전 수집(CANDIDATE), H-03·H-04(EVENT).
- MCP 도구는 승인 생성·결정, 개인정보 원문 조회, 조회 범위 변경을 할 수 없다.

## 10. 응답 상태 코드

Nest의 POST 기본값은 201이다. 명세가 200·202인 POST에는 `@HttpCode`를 붙인다. 결과에 따라 달라지는 API(B-04, C-01, D-03, F-06, H-01)는 `@Res({ passthrough: true })`로 정한다. 각 기능별 계획에 적어 두었다.

보관함의 암호문을 여는 모든 API는 명세의 Status 표에 없어도 `422 INTEGRITY_FAILED`를 낼 수 있다(명세 4.7).

## 11. 시험 기준

- **단위 시험**: 순수 함수(누락 판정, 시간 변환, 마스킹, 검색식, 결과 검증).
- **HTTP 시험**: 임시 폴더의 **파일 DB**에 001·002를 실행하고 `configureApp`을 쓴다. 외부 서비스(AI, Google, DNS·HTTP)는 가짜로 바꾼다. 실제 네트워크를 부르는 시험을 두지 않는다.
- 기능마다 공통으로 확인한다: 세션 없음 401, 잠금 423(해당 API), 정의되지 않은 필드 400, 명세 예시와 같은 응답 구조.
- 시연 자료는 가상 인물(김로비)만 쓴다.
- 완료 조건: `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run test:e2e`가 모두 통과한다. 실행하지 못한 검사는 통과로 적지 않는다.

## 12. 응답 타입

Response 타입은 API 명세의 Response 표를 그대로 옮겨 각 모듈의 `responses.ts`에 `interface`로 둔다. Nullable이 Y면 `| null`, 필드는 생략하지 않는다. 기능별 계획의 '클래스와 메서드'에 나오는 `…Response`가 이 타입이다.

---

[← 구현 계획 메인으로](README.md)
