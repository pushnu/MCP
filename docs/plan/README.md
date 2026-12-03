# RObY 구현 계획

API 명세 44개를 NestJS 백엔드로 구현하기 위한 계획이다. 기능마다 설계·DTO 코드·처리 순서·시험을 담았다. 기능별 작업 파일은 [tasks/](../../tasks/README.md)에 있다.

| 문서 | 내용 |
| --- | --- |
| [01 Nest 공통 설계](01-nest-design.md) | 스택, 모듈 구조, 시작·종료, 암호화, 트랜잭션, 시험 기준 |
| [02 공통 코드 기준](02-common-code.md) | Guard, 오류, 암호화, DB, 승인 실행 코드 (컴파일·시험 통과) |
| [DB 변경 요청](../db/change-request.md) | DB 담당과 확인할 추가 열·표와 질문 8가지 |
| [03 보완점](03-open-issues.md) | 아직 없는 자료, 확인하지 못한 것, 결정할 것, 권장 착수 순서 |
| [002_api_alignment.sql](../../src/db/migrations/002_api_alignment.sql) | 팀원 스키마 위에 실행하는 추가 SQL 제안 |
| [API 명세](../api/README.md) | 요청·응답 계약 |

## 1. 정해진 기준

| 항목 | 결정 |
| --- | --- |
| API와 DB가 다를 때 | API 명세 기준. DB는 추가 SQL로 맞추고 팀원 원본 SQL은 고치지 않음 |
| 누락 확인(D-02) | DB의 양식 요구사항 기준. AI가 찾은 요구사항은 판정에 쓰지 않음 |
| 암호화 | 칸 단위 AES-256-GCM. 파일도 DB 안에 암호화해 저장 |
| DB 접근 | ORM 없이 better-sqlite3 + Repository |
| 외부 연동 | Google 로그인(Gmail·Calendar 읽기)만 |
| 일정·담당 | 정하지 않음. 순서와 선행 관계만 표시 |

## 2. AI에게 시키는 방법

기반 작업(공통 코드, 마이그레이션, 전역 서비스, 시작·종료, 공통 시험)은 2026-12-03에 master에 들어갔다. 이제 기능만 만든다.

1. [tasks/README.md](../../tasks/README.md)의 순서대로 기능을 하나 고른다.
2. master에서 `feat/<기능ID 소문자>` 브랜치를 딴다.
3. AI에게 `tasks/<기능ID>.md 를 구현해줘`라고 한다. 규칙은 저장소 최상위 [AGENTS.md](../../AGENTS.md)에 있다.
4. `npm run check`가 통과하면 PR을 올린다. 한 PR에 기능 하나.

## 3. 기능별 계획

| 단계 | 목표 | 개수 |
| --- | --- | --- |
| 1단계 | 핵심 흐름: 메일 붙여넣기 → 분석 → 누락 확인 → 승인 → 초안·일정 등록 | 30 |
| 2단계 | 외부 연동: Gmail, ICS, Google Calendar | 8 |
| 3단계 | 보조 기능: 삭제, 버전 교체, 알림 읽음 | 6 |

### 앱·보관함

| 기능 | Method | URL | 모듈 | 단계 | 먼저 끝낼 것 |
| --- | --- | --- | --- | --- | --- |
| [A-01 앱 상태 조회](../../tasks/A-01.md) | GET | `/api/system/status` | SystemModule | 1 | 기반 |
| [A-02 보관함 최초 설정](../../tasks/A-02.md) | POST | `/api/vault/setup` | VaultModule | 1 | A-01 |
| [A-03 보관함 잠금 해제](../../tasks/A-03.md) | POST | `/api/vault/unlock` | VaultModule | 1 | A-02 |
| [A-04 보관함 잠금](../../tasks/A-04.md) | POST | `/api/vault/lock` | VaultModule | 1 | A-03 |

### 개인정보 보관

| 기능 | Method | URL | 모듈 | 단계 | 먼저 끝낼 것 |
| --- | --- | --- | --- | --- | --- |
| [B-01 개인정보 항목 조회](../../tasks/B-01.md) | GET | `/api/profile/fields` | ProfileModule | 1 | A-03 |
| [B-02 개인정보 항목 일괄 저장](../../tasks/B-02.md) | PUT | `/api/profile/fields` | ProfileModule | 1 | B-01 |
| [B-03 개인정보 항목 삭제](../../tasks/B-03.md) | DELETE | `/api/profile/fields/{fieldId}` | ProfileModule | 3 | B-02 |
| [B-04 개인정보 파일 일괄 등록 (암호화)](../../tasks/B-04.md) | POST | `/api/vault/documents` | DocumentVaultModule | 1 | A-03 |
| [B-05 보관 문서 목록 조회](../../tasks/B-05.md) | GET | `/api/vault/documents` | DocumentVaultModule | 1 | B-04 |
| [B-06 보관 문서 상세 조회](../../tasks/B-06.md) | GET | `/api/vault/documents/{documentId}` | DocumentVaultModule | 3 | B-04 |
| [B-07 보관 문서 새 버전 등록](../../tasks/B-07.md) | POST | `/api/vault/documents/{documentId}/versions` | DocumentVaultModule | 3 | B-06 |
| [B-08 보관 문서 삭제](../../tasks/B-08.md) | DELETE | `/api/vault/documents/{documentId}` | DocumentVaultModule | 3 | B-06 |

### 출처·요청 분석

| 기능 | Method | URL | 모듈 | 단계 | 먼저 끝낼 것 |
| --- | --- | --- | --- | --- | --- |
| [C-01 메일·공지 출처 등록](../../tasks/C-01.md) | POST | `/api/sources` | SourceModule | 1 | A-03 |
| [C-02 출처 상세 조회](../../tasks/C-02.md) | GET | `/api/sources/{sourceId}` | SourceModule | 1 | C-01 |
| [C-03 외부 AI 전송 내용 미리보기](../../tasks/C-03.md) | POST | `/api/sources/{sourceId}/analysis-preview` | AnalysisModule | 1 | C-02 |
| [C-04 요청 분석 실행](../../tasks/C-04.md) | POST | `/api/analyses` | AnalysisModule | 1 | C-03 |
| [C-05 분석 결과 조회](../../tasks/C-05.md) | GET | `/api/analyses/{analysisId}` | AnalysisModule | 1 | C-04 |

### 서류 준비·작성

| 기능 | Method | URL | 모듈 | 단계 | 먼저 끝낼 것 |
| --- | --- | --- | --- | --- | --- |
| [D-01 서류 양식 목록 조회](../../tasks/D-01.md) | GET | `/api/templates` | DocumentModule | 1 | 기반 |
| [D-02 준비 상태 확인 (누락 안내)](../../tasks/D-02.md) | POST | `/api/analyses/{analysisId}/preparation` | DocumentModule | 1 | B-01, B-05, C-05, D-01, I-01 |
| [D-03 서류 초안 생성](../../tasks/D-03.md) | POST | `/api/drafts` | DocumentModule | 1 | D-01, E-03 |
| [D-04 초안 조회](../../tasks/D-04.md) | GET | `/api/drafts/{draftId}` | DocumentModule | 1 | D-02, D-03 |
| [D-05 초안 DOCX 내보내기](../../tasks/D-05.md) | POST | `/api/drafts/{draftId}/export` | DocumentModule | 1 | D-04 |

### 승인

| 기능 | Method | URL | 모듈 | 단계 | 먼저 끝낼 것 |
| --- | --- | --- | --- | --- | --- |
| [E-01 승인 요청 만들기](../../tasks/E-01.md) | POST | `/api/approvals` | ApprovalModule | 1 | B-02, D-01, G-05 |
| [E-02 승인 요청 조회](../../tasks/E-02.md) | GET | `/api/approvals/{approvalId}` | ApprovalModule | 1 | E-01 |
| [E-03 승인·거절 결정](../../tasks/E-03.md) | POST | `/api/approvals/{approvalId}/decision` | ApprovalModule | 1 | E-01 |

### Google 연결·메일 검색

| 기능 | Method | URL | 모듈 | 단계 | 먼저 끝낼 것 |
| --- | --- | --- | --- | --- | --- |
| [F-01 Google 계정 연결 시작](../../tasks/F-01.md) | POST | `/api/connectors/google/connect` | ConnectorModule | 2 | A-03, F-03 |
| [F-02 Google 로그인 콜백](../../tasks/F-02.md) | GET | `/api/connectors/google/callback` | ConnectorModule | 2 | F-01 |
| [F-03 연결 상태 조회](../../tasks/F-03.md) | GET | `/api/connectors` | ConnectorModule | 2 | 기반 |
| [F-04 Google 연결 해제](../../tasks/F-04.md) | DELETE | `/api/connectors/google` | ConnectorModule | 2 | F-02 |
| [F-05 일정 관련 메일 검색](../../tasks/F-05.md) | GET | `/api/mail/messages` | MailModule | 2 | F-02 |
| [F-06 선택한 메일 가져오기](../../tasks/F-06.md) | POST | `/api/mail/messages/{messageId}/import` | MailModule | 2 | C-01, F-05 |

### 일정 수집·후보

| 기능 | Method | URL | 모듈 | 단계 | 먼저 끝낼 것 |
| --- | --- | --- | --- | --- | --- |
| [G-01 ICS 파일·URL로 일정 수집](../../tasks/G-01.md) | POST | `/api/calendar/imports/ics` | CalendarImportModule | 2 | C-04, G-03, F-06 |
| [G-02 Google Calendar에서 일정 수집](../../tasks/G-02.md) | POST | `/api/calendar/imports/google` | CalendarImportModule | 2 | F-02, G-01 |
| [G-03 일정 후보 목록 조회](../../tasks/G-03.md) | GET | `/api/event-candidates` | CalendarModule | 1 | C-04 |
| [G-04 일정 후보 상세 조회](../../tasks/G-04.md) | GET | `/api/event-candidates/{candidateId}` | CalendarModule | 1 | G-03 |
| [G-05 일정 후보 수정·제외](../../tasks/G-05.md) | PATCH | `/api/event-candidates/{candidateId}` | CalendarModule | 1 | G-04 |
| [G-06 일정 충돌·중복 확인](../../tasks/G-06.md) | POST | `/api/event-candidates/checks` | CalendarModule | 1 | G-05, H-02 |

### 일정 등록·변경

| 기능 | Method | URL | 모듈 | 단계 | 먼저 끝낼 것 |
| --- | --- | --- | --- | --- | --- |
| [H-01 승인된 일정 등록](../../tasks/H-01.md) | POST | `/api/calendar/events` | CalendarModule | 1 | E-03, G-06 |
| [H-02 로컬 일정 조회](../../tasks/H-02.md) | GET | `/api/calendar/events` | CalendarModule | 1 | A-03 |
| [H-03 기존 일정 변경](../../tasks/H-03.md) | PATCH | `/api/calendar/events/{eventId}` | CalendarModule | 1 | E-03, H-02 |
| [H-04 일정 삭제](../../tasks/H-04.md) | DELETE | `/api/calendar/events/{eventId}` | CalendarModule | 3 | H-03 |

### 알림·기록

| 기능 | Method | URL | 모듈 | 단계 | 먼저 끝낼 것 |
| --- | --- | --- | --- | --- | --- |
| [I-01 알림 목록 조회](../../tasks/I-01.md) | GET | `/api/notifications` | NotificationModule | 1 | 기반 |
| [I-02 알림 읽음 처리](../../tasks/I-02.md) | PATCH | `/api/notifications/{notificationId}` | NotificationModule | 3 | I-01 |
| [I-03 실행 기록 조회](../../tasks/I-03.md) | GET | `/api/audit-logs` | AuditModule | 1 | 기반 |

## 4. 작업 순서

선행 관계로 계산한 묶음이다. 앞 묶음이 끝나면 다음 묶음을 시작할 수 있다. 1단계만 먼저 끝내려면 각 묶음에서 2·3단계 칸을 건너뛴다.

| 묶음 | 1단계 | 2단계 | 3단계 |
| --- | --- | --- | --- |
| 1 | A-01, D-01, I-01, I-03 | F-03 | - |
| 2 | A-02 | - | I-02 |
| 3 | A-03 | - | - |
| 4 | A-04, B-01, B-04, C-01, H-02 | F-01 | - |
| 5 | B-02, B-05, C-02 | F-02 | B-06 |
| 6 | C-03 | F-04, F-05 | B-03, B-07, B-08 |
| 7 | C-04 | F-06 | - |
| 8 | C-05, G-03 | - | - |
| 9 | D-02, G-04 | G-01 | - |
| 10 | G-05 | G-02 | - |
| 11 | E-01, G-06 | - | - |
| 12 | E-02, E-03 | - | - |
| 13 | D-03, H-01, H-03 | - | - |
| 14 | D-04 | - | H-04 |
| 15 | D-05 | - | - |

MCP 도구 5개는 1단계가 끝난 뒤 D-02, D-03, G-03, G-06, H-01, H-03의 Service에 연결한다. 새 업무 규칙을 만들지 않는다.

## 5. 확인한 것과 확인하지 못한 것

남은 일은 [03 보완점](03-open-issues.md)에서 관리한다. 착수 전에 먼저 읽는다.

| 항목 | 상태 |
| --- | --- |
| 팀원 스키마 + 추가 SQL 실행 | better-sqlite3 13.2.0에서 확인 |
| 02 공통 코드 | strict 타입 검사, Nest 빌드, HTTP·암호화·실행 검사 시험 통과 |
| 기능별 DTO 코드 | 타입 검사 통과, API 명세의 요청 예시가 검증을 통과 |
| Electron 안에서 NestJS·better-sqlite3 실행, 설치 파일 | **확인하지 못함** — 개발 초기에 먼저 시험 |
| DOCX 채우기, 글 추출, ICS, MCP 라이브러리 | **선택하지 않음** — 기능별 시험으로 선택 |
| AI 제공자, Google OAuth 실제 연결 | **확인하지 못함** — 계정·키 필요 |
| 기반 작업 (전역 서비스, 시작·종료) | 2026-12-03 구현, `npm run check` 통과. 표준 입력 토큰·포트 알림·종료 동작을 직접 실행해 확인 |
| 기능별 서비스 동작 | **구현 전** — 계획의 시험은 앞으로 작성 |

## 6. 이번에 함께 고친 API 명세

고치기 전 파일은 `이전버전/RObY API 명세_2026-11-23.zip`에 있다.

| 무엇 | 고친 내용 | API |
| --- | --- | --- |
| 암호화 | DB 전체(SQLCipher)·파일 DB 밖 저장 → 칸 단위 암호화·DB 안 저장. 잠금 중 API가 DB를 못 읽는 모순이 사라짐 | A-01~03, B-04, B-08, 메인 |
| 누락 확인 | AI 요구사항 → 양식 요구사항. 발급일 조건과 ISSUE_TOO_OLD, templateId 추가 | D-01, D-02, D-04, C-05 |
| 알림 | 이동 대상에 개인정보·문서 등록 화면 추가, 자동 해제 규칙 명확화 | I-01, I-02 |
| operationId | 예시를 UUID로 통일 | A-04, D-03, E-02, H-01, H-03, H-04 |
| 계좌번호 차단 시연 | 계좌번호 항목과 FINANCE 분류 추가, AI가 조회 범위를 넓히지 못하게 규칙 추가 | B-01, B-02, D-02, I-03 |
| 취소 안내 | 취소 후보로 삭제를 승인하는 입력과 후보 상태 추가 | E-01, H-03, H-04, G-03, G-04 |
| Google | 로그인 중 잠김 423, 클라이언트 미설정 409, 연결 상태 값 통일 | A-01, F-01, F-02 |
| 시간 | 종일 일정의 끝 날짜, 마감의 end, 시간대 불명 처리 명시 | G-03, G-05, H-02 |
| 중복 | 같은 출처 항목은 기존 일정에 연결한다고 명시 | H-01 |
| 처리 규칙 재대조 | 백엔드 상태를 알리는 주체, 변경 안내 메일의 짝 찾기, 분석 실패 코드, 실행 검사 순서, 거절·제외 사유 저장, 후보끼리의 충돌 표시 | A-01, C-04, C-05, D-03, E-03, G-04~06, 메인 |
| 그 밖 | 모두 실패한 업로드의 상태 코드, limit 예외, ID 접두어, 422 공통 규칙 | B-04, 메인 |
