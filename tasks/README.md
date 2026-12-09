# 기능 작업 목록

기능 하나 = 브랜치 하나 = PR 하나. 시작하기 전에 저장소 최상위 [AGENTS.md](../AGENTS.md)를 읽는다.

## 시작하는 법

1. 아래 표에서 상태가 `대기`이고 "먼저 끝낼 것"이 `완료`인 기능을 고른다.
2. 두 사람이 같은 기능을 잡지 않도록 팀 채팅(디스코드·카톡)에 "G-03 시작"처럼 먼저 알린다.
3. `git switch -c feat/<기능ID 소문자>` 후 AI에게 `tasks/<기능ID>.md 를 구현해줘`라고 한다.
4. PR에서 이 표의 그 기능 상태를 `완료`로 바꾼다. PR이 합쳐지면 master에서 완료로 보인다.

같은 모듈 파일을 고치는 기능끼리는 동시에 하지 않고 한 사람이 이어서 한다(예: A-02~A-04는 모두 VaultModule).

## 권장 순서

1. A-01 → A-02 → A-03 → B-01을 먼저 시범 구현한다. AI 명령이 계획대로 동작하는지 확인하는 단계다.
2. Electron 안에서 백엔드가 켜지는지 시험한다 (03 보완점 V-01).
3. B-02, B-04, B-05 → C-01~C-03.
4. 시연 자료(N-01, N-02)를 채운 뒤 D와 E.
5. DB 담당 확인(Q-01) 뒤 G와 H. F와 G-02는 Google 시험 계정(N-04) 뒤.

묶음별 자세한 순서는 [구현 계획 4장](../docs/plan/README.md), 막힌 항목은 [03 보완점](../docs/plan/03-open-issues.md)에 있다.

## 상태

`대기` 아직 master에 없음 · `완료` master에 합쳐짐. 누가 하고 있는지는 팀 채팅과 열린 PR로 본다.

기반 작업(공통 코드, 마이그레이션, 전역 서비스, 시작·종료)은 **완료**(2026-12-03)다.

`보충` 단계(B-09~B-11, G-07)는 데스크톱 화면을 만들며 빠진 것을 2026-12-09에 더한 기능이다.

| ID | 기능 | 요청 | 모듈 | 단계 | 먼저 끝낼 것 | 상태 |
| --- | --- | --- | --- | --- | --- | --- |
| [A-01](A-01.md) | 앱 상태 조회 | `GET /api/system/status` | SystemModule | 1단계 | 기반 작업 | 완료 |
| [A-02](A-02.md) | 보관함 최초 설정 | `POST /api/vault/setup` | VaultModule | 1단계 | [A-01 앱 상태 조회](A-01.md) | 완료 |
| [A-03](A-03.md) | 보관함 잠금 해제 | `POST /api/vault/unlock` | VaultModule | 1단계 | [A-02 보관함 최초 설정](A-02.md) | 완료 |
| [A-04](A-04.md) | 보관함 잠금 | `POST /api/vault/lock` | VaultModule | 1단계 | [A-03 보관함 잠금 해제](A-03.md) | 완료 |
| [B-01](B-01.md) | 개인정보 항목 조회 | `GET /api/profile/fields` | ProfileModule | 1단계 | [A-03 보관함 잠금 해제](A-03.md) | 완료 |
| [B-02](B-02.md) | 개인정보 항목 일괄 저장 | `PUT /api/profile/fields` | ProfileModule | 1단계 | [B-01 개인정보 항목 조회](B-01.md) | 완료 |
| [B-03](B-03.md) | 개인정보 항목 삭제 | `DELETE /api/profile/fields/{fieldId}` | ProfileModule | 3단계 | [B-02 개인정보 항목 일괄 저장](B-02.md) | 완료 |
| [B-04](B-04.md) | 개인정보 파일 일괄 등록 (암호화) | `POST /api/vault/documents` | DocumentVaultModule | 1단계 | [A-03 보관함 잠금 해제](A-03.md) | 완료 |
| [B-05](B-05.md) | 보관 문서 목록 조회 | `GET /api/vault/documents` | DocumentVaultModule | 1단계 | [B-04 개인정보 파일 일괄 등록 (암호화)](B-04.md) | 완료 |
| [B-06](B-06.md) | 보관 문서 상세 조회 | `GET /api/vault/documents/{documentId}` | DocumentVaultModule | 3단계 | [B-04 개인정보 파일 일괄 등록 (암호화)](B-04.md) | 완료 |
| [B-07](B-07.md) | 보관 문서 새 버전 등록 | `POST /api/vault/documents/{documentId}/versions` | DocumentVaultModule | 3단계 | [B-06 보관 문서 상세 조회](B-06.md) | 완료 |
| [B-08](B-08.md) | 보관 문서 삭제 | `DELETE /api/vault/documents/{documentId}` | DocumentVaultModule | 3단계 | [B-06 보관 문서 상세 조회](B-06.md) | 완료 |
| [B-09](B-09.md) | 보관 문서 파일 받기 | `GET /api/vault/documents/{documentId}/file` | DocumentVaultModule | 보충 | [B-06 보관 문서 상세 조회](B-06.md) | 대기 |
| [B-10](B-10.md) | 보관 문서 휴지통으로 옮기기 | `POST /api/vault/documents/{documentId}/trash` | DocumentVaultModule | 보충 | [B-08 보관 문서 삭제](B-08.md) | 대기 |
| [B-11](B-11.md) | 보관 문서 휴지통에서 복원 | `POST /api/vault/documents/{documentId}/restore` | DocumentVaultModule | 보충 | [B-10 보관 문서 휴지통으로 옮기기](B-10.md) | 대기 |
| [C-01](C-01.md) | 메일·공지 출처 등록 | `POST /api/sources` | SourceModule | 1단계 | [A-03 보관함 잠금 해제](A-03.md) | 완료 |
| [C-02](C-02.md) | 출처 상세 조회 | `GET /api/sources/{sourceId}` | SourceModule | 1단계 | [C-01 메일·공지 출처 등록](C-01.md) | 완료 |
| [C-03](C-03.md) | 외부 AI 전송 내용 미리보기 | `POST /api/sources/{sourceId}/analysis-preview` | AnalysisModule | 1단계 | [C-02 출처 상세 조회](C-02.md) | 완료 |
| [C-04](C-04.md) | 요청 분석 실행 | `POST /api/analyses` | AnalysisModule | 1단계 | [C-03 외부 AI 전송 내용 미리보기](C-03.md) | 완료 |
| [C-05](C-05.md) | 분석 결과 조회 | `GET /api/analyses/{analysisId}` | AnalysisModule | 1단계 | [C-04 요청 분석 실행](C-04.md) | 완료 |
| [D-01](D-01.md) | 서류 양식 목록 조회 | `GET /api/templates` | DocumentModule | 1단계 | 기반 작업 | 완료 |
| [D-02](D-02.md) | 준비 상태 확인 (누락 안내) | `POST /api/analyses/{analysisId}/preparation` | DocumentModule | 1단계 | [B-01 개인정보 항목 조회](B-01.md), [B-05 보관 문서 목록 조회](B-05.md), [C-05 분석 결과 조회](C-05.md), [D-01 서류 양식 목록 조회](D-01.md), [I-01 알림 목록 조회](I-01.md) | 완료 |
| [D-03](D-03.md) | 서류 초안 생성 | `POST /api/drafts` | DocumentModule | 1단계 | [D-01 서류 양식 목록 조회](D-01.md), [E-03 승인·거절 결정](E-03.md) | 완료 |
| [D-04](D-04.md) | 초안 조회 | `GET /api/drafts/{draftId}` | DocumentModule | 1단계 | [D-02 준비 상태 확인 (누락 안내)](D-02.md), [D-03 서류 초안 생성](D-03.md) | 완료 |
| [D-05](D-05.md) | 초안 DOCX 내보내기 | `POST /api/drafts/{draftId}/export` | DocumentModule | 1단계 | [D-04 초안 조회](D-04.md) | 완료 |
| [E-01](E-01.md) | 승인 요청 만들기 | `POST /api/approvals` | ApprovalModule | 1단계 | [B-02 개인정보 항목 일괄 저장](B-02.md), [D-01 서류 양식 목록 조회](D-01.md), [G-05 일정 후보 수정·제외](G-05.md) | 완료 |
| [E-02](E-02.md) | 승인 요청 조회 | `GET /api/approvals/{approvalId}` | ApprovalModule | 1단계 | [E-01 승인 요청 만들기](E-01.md) | 완료 |
| [E-03](E-03.md) | 승인·거절 결정 | `POST /api/approvals/{approvalId}/decision` | ApprovalModule | 1단계 | [E-01 승인 요청 만들기](E-01.md) | 완료 |
| [F-01](F-01.md) | Google 계정 연결 시작 | `POST /api/connectors/google/connect` | ConnectorModule | 2단계 | [A-03 보관함 잠금 해제](A-03.md), [F-03 연결 상태 조회](F-03.md) | 완료 |
| [F-02](F-02.md) | Google 로그인 콜백 | `GET /api/connectors/google/callback` | ConnectorModule | 2단계 | [F-01 Google 계정 연결 시작](F-01.md) | 완료 |
| [F-03](F-03.md) | 연결 상태 조회 | `GET /api/connectors` | ConnectorModule | 2단계 | 기반 작업 | 완료 |
| [F-04](F-04.md) | Google 연결 해제 | `DELETE /api/connectors/google` | ConnectorModule | 2단계 | [F-02 Google 로그인 콜백](F-02.md) | 완료 |
| [F-05](F-05.md) | 일정 관련 메일 검색 | `GET /api/mail/messages` | MailModule | 2단계 | [F-02 Google 로그인 콜백](F-02.md) | 완료 |
| [F-06](F-06.md) | 선택한 메일 가져오기 | `POST /api/mail/messages/{messageId}/import` | MailModule | 2단계 | [C-01 메일·공지 출처 등록](C-01.md), [F-05 일정 관련 메일 검색](F-05.md) | 완료 |
| [G-01](G-01.md) | ICS 파일·URL로 일정 수집 | `POST /api/calendar/imports/ics` | CalendarImportModule | 2단계 | [C-04 요청 분석 실행](C-04.md), [G-03 일정 후보 목록 조회](G-03.md), [F-06 선택한 메일 가져오기](F-06.md) (F-06은 메일 첨부 방식에만 필요) | 완료 |
| [G-02](G-02.md) | Google Calendar에서 일정 수집 | `POST /api/calendar/imports/google` | CalendarImportModule | 2단계 | [F-02 Google 로그인 콜백](F-02.md), [G-01 ICS 파일·URL로 일정 수집](G-01.md) | 완료 |
| [G-03](G-03.md) | 일정 후보 목록 조회 | `GET /api/event-candidates` | CalendarModule | 1단계 | [C-04 요청 분석 실행](C-04.md) | 완료 |
| [G-04](G-04.md) | 일정 후보 상세 조회 | `GET /api/event-candidates/{candidateId}` | CalendarModule | 1단계 | [G-03 일정 후보 목록 조회](G-03.md) | 완료 |
| [G-05](G-05.md) | 일정 후보 수정·제외 | `PATCH /api/event-candidates/{candidateId}` | CalendarModule | 1단계 | [G-04 일정 후보 상세 조회](G-04.md) | 완료 |
| [G-06](G-06.md) | 일정 충돌·중복 확인 | `POST /api/event-candidates/checks` | CalendarModule | 1단계 | [G-05 일정 후보 수정·제외](G-05.md), [H-02 로컬 일정 조회](H-02.md) | 완료 |
| [G-07](G-07.md) | 일정 후보 직접 만들기 | `POST /api/event-candidates` | CalendarModule | 보충 | [G-05 일정 후보 수정·제외](G-05.md) | 대기 |
| [H-01](H-01.md) | 승인된 일정 등록 | `POST /api/calendar/events` | CalendarModule | 1단계 | [E-03 승인·거절 결정](E-03.md), [G-06 일정 충돌·중복 확인](G-06.md) | 완료 |
| [H-02](H-02.md) | 로컬 일정 조회 | `GET /api/calendar/events` | CalendarModule | 1단계 | [A-03 보관함 잠금 해제](A-03.md) | 완료 |
| [H-03](H-03.md) | 기존 일정 변경 | `PATCH /api/calendar/events/{eventId}` | CalendarModule | 1단계 | [E-03 승인·거절 결정](E-03.md), [H-02 로컬 일정 조회](H-02.md) | 완료 |
| [H-04](H-04.md) | 일정 삭제 | `DELETE /api/calendar/events/{eventId}` | CalendarModule | 3단계 | [H-03 기존 일정 변경](H-03.md) | 완료 |
| [I-01](I-01.md) | 알림 목록 조회 | `GET /api/notifications` | NotificationModule | 1단계 | 기반 작업 | 완료 |
| [I-02](I-02.md) | 알림 읽음 처리 | `PATCH /api/notifications/{notificationId}` | NotificationModule | 3단계 | [I-01 알림 목록 조회](I-01.md) | 완료 |
| [I-03](I-03.md) | 실행 기록 조회 | `GET /api/audit-logs` | AuditModule | 1단계 | 기반 작업 | 완료 |
