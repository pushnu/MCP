# RObY API 명세

Windows PC 앱 **로비(RObY)** 의 로컬 백엔드(NestJS + TypeScript + SQLite, 칸 단위 암호화) API 명세. React 화면 → Electron preload/IPC → Electron Main → 같은 PC의 NestJS 순서로 호출한다.

| 항목 | 내용 |
| --- | --- |
| 기준 문서 | RObY_Project_Plan_2026-11-16 (로비 프로젝트 계획서) |
| 작성일 | 2026-11-23 (2026-12-01 수정: DB 스키마 대조, 2026-12-09 보충: 화면 구현에 필요한 B-09~B-11, G-07) |
| 상태 | 초안 (팀 검토 전) |
| 엔드포인트 수 | 48개 (MVP 36 · 보조 12) |
| 노션 DB용 표 | [엔드포인트.csv](endpoints.csv) |

> **단계** — `MVP`: 이번에 정한 MVP 기능을 직접 수행하는 API. `보조`: MVP가 실제로 동작하려면 필요한 전제 API(잠금 해제, 승인, 알림 등).

## 1. 엔드포인트 목록

기능 이름을 누르면 상세 명세(Request · Response · Example · Status · 처리 규칙)로 이동한다.

### A. 앱·보관함

앱 시작 확인과 암호화 보관함 설정·잠금 해제·잠금. 다른 모든 개인정보 API의 전제.

| ID | 기능 | Method | URL | 사용자 | 단계 |
| --- | --- | --- | --- | --- | --- |
| A-01 | [앱 상태 조회](A-01.md) | GET | `/api/system/status` | 앱 세션 | 보조 |
| A-02 | [보관함 최초 설정](A-02.md) | POST | `/api/vault/setup` | 앱 세션 | 보조 |
| A-03 | [보관함 잠금 해제](A-03.md) | POST | `/api/vault/unlock` | 앱 세션 | 보조 |
| A-04 | [보관함 잠금](A-04.md) | POST | `/api/vault/lock` | 앱 세션 | 보조 |

### B. 개인정보 보관

MVP ① 개인정보 일괄 보관(암호화). 개인정보 항목과 개인 문서 파일을 암호화해 관리.

| ID | 기능 | Method | URL | 사용자 | 단계 |
| --- | --- | --- | --- | --- | --- |
| B-01 | [개인정보 항목 조회](B-01.md) | GET | `/api/profile/fields` | 앱 세션 + 잠금 해제 | MVP |
| B-02 | [개인정보 항목 일괄 저장](B-02.md) | PUT | `/api/profile/fields` | 앱 세션 + 잠금 해제 | MVP |
| B-03 | [개인정보 항목 삭제](B-03.md) | DELETE | `/api/profile/fields/{fieldId}` | 앱 세션 + 잠금 해제 | MVP |
| B-04 | [개인정보 파일 일괄 등록 (암호화)](B-04.md) | POST | `/api/vault/documents` | 앱 세션 + 잠금 해제 | MVP |
| B-05 | [보관 문서 목록 조회](B-05.md) | GET | `/api/vault/documents` | 앱 세션 + 잠금 해제 | MVP |
| B-06 | [보관 문서 상세 조회](B-06.md) | GET | `/api/vault/documents/{documentId}` | 앱 세션 + 잠금 해제 | MVP |
| B-07 | [보관 문서 새 버전 등록](B-07.md) | POST | `/api/vault/documents/{documentId}/versions` | 앱 세션 + 잠금 해제 | MVP |
| B-08 | [보관 문서 삭제](B-08.md) | DELETE | `/api/vault/documents/{documentId}` | 앱 세션 + 잠금 해제 | MVP |
| B-09 | [보관 문서 파일 받기](B-09.md) | GET | `/api/vault/documents/{documentId}/file` | 앱 세션 + 잠금 해제 | MVP |
| B-10 | [보관 문서 휴지통으로 옮기기](B-10.md) | POST | `/api/vault/documents/{documentId}/trash` | 앱 세션 + 잠금 해제 | MVP |
| B-11 | [보관 문서 휴지통에서 복원](B-11.md) | POST | `/api/vault/documents/{documentId}/restore` | 앱 세션 + 잠금 해제 | MVP |

### C. 출처·요청 분석

메일·공지 입력과 외부 AI 분석. 서류(D)와 일정(G)이 함께 쓰는 공통 단계. MVP ③ '메일·공지에서 일정 추출' 포함.

| ID | 기능 | Method | URL | 사용자 | 단계 |
| --- | --- | --- | --- | --- | --- |
| C-01 | [메일·공지 출처 등록](C-01.md) | POST | `/api/sources` | 앱 세션 + 잠금 해제 | MVP |
| C-02 | [출처 상세 조회](C-02.md) | GET | `/api/sources/{sourceId}` | 앱 세션 + 잠금 해제 | MVP |
| C-03 | [외부 AI 전송 내용 미리보기](C-03.md) | POST | `/api/sources/{sourceId}/analysis-preview` | 앱 세션 + 잠금 해제 | MVP |
| C-04 | [요청 분석 실행](C-04.md) | POST | `/api/analyses` | 앱 세션 + 잠금 해제 | MVP |
| C-05 | [분석 결과 조회](C-05.md) | GET | `/api/analyses/{analysisId}` | 앱 세션 + 잠금 해제 | MVP |

### D. 서류 준비·작성

MVP ② 개인정보 기반 서류 작성. 필요한 정보·서류 파악, 누락 통지, DOCX 초안 생성.

| ID | 기능 | Method | URL | 사용자 | 단계 |
| --- | --- | --- | --- | --- | --- |
| D-01 | [서류 양식 목록 조회](D-01.md) | GET | `/api/templates` | 앱 세션 | MVP |
| D-02 | [준비 상태 확인 (누락 안내)](D-02.md) | POST | `/api/analyses/{analysisId}/preparation` | 앱 세션 + 잠금 해제 | MVP |
| D-03 | [서류 초안 생성](D-03.md) | POST | `/api/drafts` | 앱 세션 + 잠금 해제 | MVP |
| D-04 | [초안 조회](D-04.md) | GET | `/api/drafts/{draftId}` | 앱 세션 + 잠금 해제 | MVP |
| D-05 | [초안 DOCX 내보내기](D-05.md) | POST | `/api/drafts/{draftId}/export` | 앱 세션 + 잠금 해제 | MVP |

### E. 승인

서류 작성과 일정 등록·변경·삭제 전에 사용자가 범위를 확인하고 허용하는 공통 단계.

| ID | 기능 | Method | URL | 사용자 | 단계 |
| --- | --- | --- | --- | --- | --- |
| E-01 | [승인 요청 만들기](E-01.md) | POST | `/api/approvals` | 앱 세션 + 잠금 해제 | 보조 |
| E-02 | [승인 요청 조회](E-02.md) | GET | `/api/approvals/{approvalId}` | 앱 세션 + 잠금 해제 | 보조 |
| E-03 | [승인·거절 결정](E-03.md) | POST | `/api/approvals/{approvalId}/decision` | 앱 세션 + 잠금 해제 | 보조 |

### F. Google 연결·메일 검색

MVP ③ '일정 관련 메일 검색'. Google 로그인 하나로 Gmail·Calendar 읽기.

| ID | 기능 | Method | URL | 사용자 | 단계 |
| --- | --- | --- | --- | --- | --- |
| F-01 | [Google 계정 연결 시작](F-01.md) | POST | `/api/connectors/google/connect` | 앱 세션 + 잠금 해제 | MVP |
| F-02 | [Google 로그인 콜백](F-02.md) | GET | `/api/connectors/google/callback` | Google 리디렉션 (앱 세션 없음) | MVP |
| F-03 | [연결 상태 조회](F-03.md) | GET | `/api/connectors` | 앱 세션 | MVP |
| F-04 | [Google 연결 해제](F-04.md) | DELETE | `/api/connectors/google` | 앱 세션 + 잠금 해제 | MVP |
| F-05 | [일정 관련 메일 검색](F-05.md) | GET | `/api/mail/messages` | 앱 세션 + 잠금 해제 | MVP |
| F-06 | [선택한 메일 가져오기](F-06.md) | POST | `/api/mail/messages/{messageId}/import` | 앱 세션 + 잠금 해제 | MVP |

### G. 일정 수집·후보

MVP ③ 'API·ICS 일정 수집', '일정 후보 조회', '충돌·중복 확인'.

| ID | 기능 | Method | URL | 사용자 | 단계 |
| --- | --- | --- | --- | --- | --- |
| G-01 | [ICS 파일·URL로 일정 수집](G-01.md) | POST | `/api/calendar/imports/ics` | 앱 세션 + 잠금 해제 | MVP |
| G-02 | [Google Calendar에서 일정 수집](G-02.md) | POST | `/api/calendar/imports/google` | 앱 세션 + 잠금 해제 | MVP |
| G-03 | [일정 후보 목록 조회](G-03.md) | GET | `/api/event-candidates` | 앱 세션 + 잠금 해제 | MVP |
| G-04 | [일정 후보 상세 조회](G-04.md) | GET | `/api/event-candidates/{candidateId}` | 앱 세션 + 잠금 해제 | MVP |
| G-05 | [일정 후보 수정·제외](G-05.md) | PATCH | `/api/event-candidates/{candidateId}` | 앱 세션 + 잠금 해제 | MVP |
| G-06 | [일정 충돌·중복 확인](G-06.md) | POST | `/api/event-candidates/checks` | 앱 세션 + 잠금 해제 | MVP |
| G-07 | [일정 후보 직접 만들기](G-07.md) | POST | `/api/event-candidates` | 앱 세션 + 잠금 해제 | MVP |

### H. 일정 등록·변경

MVP ③ '승인된 일정 등록', '기존 일정 변경'. 로컬 캘린더 기준.

| ID | 기능 | Method | URL | 사용자 | 단계 |
| --- | --- | --- | --- | --- | --- |
| H-01 | [승인된 일정 등록](H-01.md) | POST | `/api/calendar/events` | 앱 세션 + 잠금 해제 | MVP |
| H-02 | [로컬 일정 조회](H-02.md) | GET | `/api/calendar/events` | 앱 세션 + 잠금 해제 | 보조 |
| H-03 | [기존 일정 변경](H-03.md) | PATCH | `/api/calendar/events/{eventId}` | 앱 세션 + 잠금 해제 | MVP |
| H-04 | [일정 삭제](H-04.md) | DELETE | `/api/calendar/events/{eventId}` | 앱 세션 + 잠금 해제 | 보조 |

### I. 알림·기록

누락·마감 알림과 승인·실행·차단 기록 조회.

| ID | 기능 | Method | URL | 사용자 | 단계 |
| --- | --- | --- | --- | --- | --- |
| I-01 | [알림 목록 조회](I-01.md) | GET | `/api/notifications` | 앱 세션 | 보조 |
| I-02 | [알림 읽음 처리](I-02.md) | PATCH | `/api/notifications/{notificationId}` | 앱 세션 | 보조 |
| I-03 | [실행 기록 조회](I-03.md) | GET | `/api/audit-logs` | 앱 세션 + 잠금 해제 | 보조 |

## 2. MVP 항목과 API 대응

| MVP 항목 | 담당 API |
| --- | --- |
| ① 개인 정보 일괄 보관(암호화) | [B-01 개인정보 항목 조회](B-01.md)<br>[B-02 개인정보 항목 일괄 저장](B-02.md)<br>[B-03 개인정보 항목 삭제](B-03.md)<br>[B-04 개인정보 파일 일괄 등록 (암호화)](B-04.md)<br>[B-05 보관 문서 목록 조회](B-05.md)<br>[B-06 보관 문서 상세 조회](B-06.md)<br>[B-07 보관 문서 새 버전 등록](B-07.md)<br>[B-08 보관 문서 삭제](B-08.md)<br>[B-09 보관 문서 파일 받기](B-09.md)<br>[B-10 보관 문서 휴지통으로 옮기기](B-10.md)<br>[B-11 보관 문서 휴지통에서 복원](B-11.md) |
| ② 개인 정보 기반 서류 작성 — 필요한 문서·정보 파악 | [C-04 요청 분석 실행](C-04.md)<br>[C-05 분석 결과 조회](C-05.md) |
| ② 〃 — 양식 요구사항과 보유 자료 비교, 누락 통지 | [D-02 준비 상태 확인 (누락 안내)](D-02.md)<br>[I-01 알림 목록 조회](I-01.md) |
| ② 〃 — 서류 작성 | [D-01 서류 양식 목록 조회](D-01.md)<br>[E-01 승인 요청 만들기](E-01.md)<br>[E-03 승인·거절 결정](E-03.md)<br>[D-03 서류 초안 생성](D-03.md)<br>[D-04 초안 조회](D-04.md)<br>[D-05 초안 DOCX 내보내기](D-05.md) |
| ③ 일정 관련 메일 검색 | [F-01 Google 계정 연결 시작](F-01.md)<br>[F-05 일정 관련 메일 검색](F-05.md)<br>[F-06 선택한 메일 가져오기](F-06.md) |
| ③ 메일·공지에서 일정 추출 | [C-01 메일·공지 출처 등록](C-01.md)<br>[C-03 외부 AI 전송 내용 미리보기](C-03.md)<br>[C-04 요청 분석 실행](C-04.md)<br>[C-05 분석 결과 조회](C-05.md) |
| ③ API 또는 ICS로 일정 수집 | [G-01 ICS 파일·URL로 일정 수집](G-01.md)<br>[G-02 Google Calendar에서 일정 수집](G-02.md) |
| ③ 추출된 일정 후보 조회 | [G-03 일정 후보 목록 조회](G-03.md)<br>[G-04 일정 후보 상세 조회](G-04.md)<br>[G-05 일정 후보 수정·제외](G-05.md)<br>[G-07 일정 후보 직접 만들기](G-07.md) |
| ③ 일정 충돌 및 중복 확인 | [G-06 일정 충돌·중복 확인](G-06.md) |
| ③ 승인된 일정 등록 | [E-01 승인 요청 만들기](E-01.md)<br>[E-03 승인·거절 결정](E-03.md)<br>[H-01 승인된 일정 등록](H-01.md) |
| ③ 기존 일정 변경 | [E-01 승인 요청 만들기](E-01.md)<br>[E-03 승인·거절 결정](E-03.md)<br>[H-03 기존 일정 변경](H-03.md) |

## 3. 대표 흐름 (기획서 3장 시연 시나리오)

가상 인물 김로비가 직무교육 참가 안내 메일을 받아 서류를 준비하고 일정을 등록하는 순서다. 상세 명세의 Example도 이 시나리오 값으로 맞췄다.

1. 앱 시작·잠금 해제 — [A-01 앱 상태 조회](A-01.md), [A-03 보관함 잠금 해제](A-03.md)
2. Gmail에서 안내 메일 찾기 → 한 건 가져오기 — [F-05 일정 관련 메일 검색](F-05.md), [F-06 선택한 메일 가져오기](F-06.md)
3. 외부 AI로 보낼 내용 확인 → 분석 — [C-03 외부 AI 전송 내용 미리보기](C-03.md), [C-04 요청 분석 실행](C-04.md), [C-05 분석 결과 조회](C-05.md)
4. 보관함과 비교: 프로필 준비됨, 사전 과제 없음 → 알림 — [D-02 준비 상태 확인 (누락 안내)](D-02.md), [I-01 알림 목록 조회](I-01.md)
5. 이름·연락처·이메일 사용 승인 → 초안 생성 → 확인·내보내기 — [E-01 승인 요청 만들기](E-01.md), [E-03 승인·거절 결정](E-03.md), [D-03 서류 초안 생성](D-03.md), [D-04 초안 조회](D-04.md), [D-05 초안 DOCX 내보내기](D-05.md)
6. 마감·교육 일정 후보 확인 → 충돌 검사(12/5 15~16시 개인 약속과 겹침) — [G-03 일정 후보 목록 조회](G-03.md), [G-06 일정 충돌·중복 확인](G-06.md)
7. 등록 승인(교육은 충돌 허용) → 등록 — [E-01 승인 요청 만들기](E-01.md), [E-03 승인·거절 결정](E-03.md), [H-01 승인된 일정 등록](H-01.md)
8. 승인·실행·차단 기록 표시 (승인 안 된 계좌번호 조회 차단 포함) — [I-03 실행 기록 조회](I-03.md)

```
메일 검색 ─▶ 메일 가져오기 ─▶ 전송 미리보기 ─▶ 요청 분석 ─┬─▶ 준비 상태 확인 ─▶ (누락 알림)
  F-05         F-06            C-03            C-04/05   │      D-02            I-01
                                                        │
                                                        ├─▶ 승인 요청·결정 ─▶ 초안 생성 ─▶ 내보내기
                                                        │     E-01/E-03        D-03        D-05
                                                        │
ICS·Google 수집 ─────────────────────────────────────────┴─▶ 일정 후보 ─▶ 충돌·중복 ─▶ 승인 ─▶ 등록 / 변경
  G-01/G-02                                                  G-03~05      G-06       E-01/03   H-01 / H-03
```

## 4. 공통 규칙

### 4.1 주소

- 기본 주소: `http://127.0.0.1:{port}/api` — NestJS는 루프백 주소에만 연결하고 외부 네트워크에 열지 않는다. 포트는 앱 시작 시 Electron이 정해 NestJS에 넘긴다.
- **결정 필요:** 경로 앞부분(`/api`)은 로컬 설치 구조에 따라 바뀔 수 있어 보류. 구조상 다른 제약이 없으면 `/api`를 쓴다.

### 4.2 인증과 잠금

로비는 사용자 PC에서 혼자 쓰는 앱이라 회원가입·로그인이 없다. 대신 두 가지를 검사한다.

| 구분 | 방법 | 실패 시 |
| --- | --- | --- |
| 앱 세션 | Electron Main이 실행할 때마다 무작위 **앱 세션 토큰**을 만들어 NestJS에 넘기고, 모든 요청에 `Authorization: Bearer <appSessionToken>`을 붙인다. React 화면은 토큰을 직접 갖지 않는다. 같은 PC의 다른 프로그램이 포트로 직접 요청하는 것을 막는다. | 401 `SESSION_INVALID` |
| 보관함 잠금 | 개인정보·문서·메일 본문·일정을 다루는 API는 보관함이 잠금 해제된 상태에서만 동작한다. | 423 `VAULT_LOCKED` |

상세 명세의 **사용자** 값 의미:

- `앱 세션` — 앱 세션 토큰만 필요 (잠금 중에도 호출 가능, 개인정보 미포함 또는 가림)
- `앱 세션 + 잠금 해제` — 앱 세션 토큰 + 보관함 잠금 해제 필요
- `Google 리디렉션 (앱 세션 없음)` — Google 로그인 후 브라우저가 부르는 콜백. state·PKCE로 검증

### 4.3 요청·응답 형식

- 본문은 `application/json`, 파일 업로드는 `multipart/form-data`.
- 성공 응답은 결과 객체를 그대로 반환한다. 실패 응답은 `{"error": {"code", "message", "details"?}}`.
- 일정 시각은 오프셋을 포함한 ISO 8601 (`2026-12-05T14:00:00+09:00`)과 IANA 시간대(`Asia/Seoul`)를 함께 쓴다. 생성·수정 시각 같은 시스템 시각은 UTC(`...Z`).
- 날짜만 필요한 값은 `YYYY-MM-DD`.
- ID는 접두어 + 번호 형식의 문자열 예시를 쓴다: `FLD`(개인정보 항목), `DOC`(보관 문서), `SRC`(출처), `PRV`(전송 미리보기), `ANL`(분석), `PRP`(준비 확인), `TPL`(양식), `DRF`(초안), `APR`(승인), `CND`(일정 후보), `EVT`(일정), `IMP`(수집), `NTF`(알림), `LOG`(기록), `VLT`(보관함), `ATT`(첨부), `REQ`(AI가 찾은 요구), `FRQ`(양식 요구사항). `FLD001`처럼 쓴 값은 예시이며 화면은 ID를 해석하지 않는다. `operationId`는 접두어 없는 UUID v4다.

### 4.4 목록 조회

- `limit`(기본 20, 최대 100. 예외: H-02 기본 100, F-05 최대 50) + `cursor` → 응답의 `nextCursor`. 다음 페이지가 없으면 `nextCursor: null`.
- 결과가 없으면 200과 빈 배열.

### 4.5 동시 수정과 중복 실행 방지

- 수정·삭제는 `revision`(또는 문서 `currentVersion`)을 함께 보내고, 서버 값과 다르면 409 `STALE_REVISION`.
- 서류 생성·일정 등록·변경·삭제는 `operationId`(UUID)를 받는다. 같은 `operationId`로 다시 오면 새로 실행하지 않고 기존 결과를 `alreadyProcessed: true`로 반환한다. 같은 ID에 다른 승인이 오면 409 `OPERATION_MISMATCH`.
- 실행 성공 여부가 불분명하면(예: 저장 중 종료) 무조건 재실행하지 않고 다음 실행 때 실제 상태를 대조한다.

### 4.6 승인과 실행 검사

개인정보를 실제로 쓰거나 캘린더를 바꾸는 API(D-03, H-01, H-03, H-04)는 **승인 ID가 있어야** 실행된다.

1. 화면이 실행할 내용을 정해 승인 요청을 만든다 — [E-01 승인 요청 만들기](E-01.md). 서버가 현재 자료 버전을 고정하고 화면에 보여줄 요약(`summary`)과 `scopeHash`를 만든다.
2. 사용자가 승인 패널에서 승인/거절 — [E-03 승인·거절 결정](E-03.md).
3. 실행 API가 `approvalId`로 승인 기록을 다시 조회해 범위·버전·만료·중복 실행을 검사한 뒤 실행하고 기록을 남긴다.

승인 생성·결정 API는 신뢰 UI(Electron 승인 화면)에서만 호출하며, AI가 쓰는 MCP 도구로는 공개하지 않는다. 메일 본문이나 AI 응답에 적힌 '승인' 문구는 승인으로 인정하지 않는다.

### 4.7 공통 오류 코드

| HTTP | code | 의미 | 다음 행동 |
| --- | --- | --- | --- |
| 400 | `VALIDATION_ERROR` | 필수 값 누락·형식 오류·허용하지 않은 값 | 값 수정 |
| 401 | `SESSION_INVALID` | 앱 세션 토큰 없음·불일치 | 앱 재시작 |
| 401 | `WRONG_PASSWORD` | 보관함 비밀번호 불일치 | 다시 입력 |
| 403 | `APPROVAL_REQUIRED` | 승인 없음·거절됨·만료됨 | 승인 화면에서 다시 승인 |
| 403 | `SCOPE_MISMATCH` | 승인한 정보·자료·대상 범위를 벗어난 요청 | 계획 수정 후 재승인 |
| 404 | `NOT_FOUND` | 리소스 없음 | 목록 다시 조회 |
| 409 | `STALE_REVISION / STALE_VERSION` | 조회 후 다른 곳에서 먼저 수정됨 | 다시 조회 |
| 409 | `STALE_APPROVAL` | 승인 후 사용 자료·대상 버전이 바뀜 | 차이 확인 후 재승인 |
| 409 | `OPERATION_MISMATCH` | 같은 operationId에 다른 실행 요청 | 새 operationId |
| 409 | `RECONCILIATION_REQUIRED` | 같은 operationId의 이전 실행 결과가 확인되지 않음 | 실제 결과 확인 전 재실행 금지 |
| 409 | `CALENDAR_CONFLICT` | 허용하지 않은 시간 겹침 | 후보 수정 또는 충돌 허용 재승인 |
| 409 | `GOOGLE_NOT_CONNECTED / GOOGLE_AUTH_EXPIRED` | Google 미연결·토큰 만료 | Google 다시 연결 |
| 413 | `FILE_TOO_LARGE` | 파일 크기 초과 | 작은 파일 사용 |
| 415 | `UNSUPPORTED_FILE_TYPE` | 지원하지 않는 형식 | 지원 형식 안내 |
| 422 | `INTEGRITY_FAILED` | 저장된 암호문·키의 무결성 검증 실패. 보관함 자료를 읽는 모든 API에서 날 수 있다 | 해당 자료 사용 중단 |
| 423 | `VAULT_LOCKED` | 보관함 잠김 | 잠금 해제 |
| 429 | `RATE_LIMITED / TOO_MANY_ATTEMPTS` | 요청 한도 초과·비밀번호 연속 실패 | 잠시 후 재시도 |
| 500 | `INTERNAL_ERROR / OUTPUT_WRITE_FAILED` | 내부 오류·파일 저장 실패 | 기록 확인 후 재시도 |
| 502 | `EXTERNAL_UNAVAILABLE / GMAIL_API_ERROR 등` | 외부 서비스(Google·AI·ICS URL) 오류 | 조회만 제한적 재시도 |

각 API에서만 쓰는 코드(`PREVIEW_EXPIRED`, `CANDIDATE_ALREADY_REGISTERED` 등)는 상세 명세의 Status 표에 적었다.

## 5. 참고: MCP 도구와의 관계

기획서 9장의 MCP 도구는 HTTP API가 아니라 AI가 호출하는 도구 규약이다. MCP 서버는 NestJS 안에서 아래 API와 **같은 서비스·같은 실행 검사**를 거친다.

| MCP 도구 | 같은 기능의 API |
| --- | --- |
| `get_preparation_status` | [D-02 준비 상태 확인 (누락 안내)](D-02.md) |
| `execute_document_draft` | [D-03 서류 초안 생성](D-03.md) |
| `list_event_candidates` | [G-03 일정 후보 목록 조회](G-03.md) |
| `check_calendar_conflicts` | [G-06 일정 충돌·중복 확인](G-06.md) |
| `execute_calendar_change` | [H-01 승인된 일정 등록](H-01.md), [H-03 기존 일정 변경](H-03.md) |

## 6. 이번 명세에서 제외 (후속)

- 백업 만들기·다른 PC 복원·복구 수단 설정 (기획서 14장)
- 문서에서 개인정보 자동 추출(OCR)과 추출안 승인
- 정보 갱신 확인 주기 설정·갱신 완료 반영 (기획서 15장 갱신 알림)
- 승인 없이 로컬 일정에 바로 넣는 입력, ICS 내보내기 (직접 쓴 일정은 [G-07](G-07.md)로 후보를 만든 뒤 승인을 거친다)
- 외부 캘린더(Google Calendar)에 일정 쓰기·변경
- 서류 양식 등록 API (MVP는 팀이 만든 고정 양식 1개)
- 학교 시스템 등 Google 외 일정 API
- 앱을 닫은 뒤의 백그라운드 알림

## 7. 결정이 필요한 사항

| 항목 | 현재 안 | 관련 API |
| --- | --- | --- |
| DB 추가 표·열 | 구현 계획의 DB 제안(002_api_alignment.sql)을 DB 담당과 확인 | 전체 |
| API 경로 앞부분 | `/api` (로컬 설치 구조 확정 후 결정) | 전체 |
| 휴지통 자동 비우기 | 하지 않음. 사용자가 영구 삭제([B-08](B-08.md)) | [B-10 보관 문서 휴지통으로 옮기기](B-10.md) |
| 파일 크기·개수 제한 | 파일당 20MB, 한 번에 10개 | [B-04 개인정보 파일 일괄 등록 (암호화)](B-04.md), [B-07 보관 문서 새 버전 등록](B-07.md), [C-01 메일·공지 출처 등록](C-01.md) |
| ICS URL 제한 | 5MB, 10초, https만 | [G-01 ICS 파일·URL로 일정 수집](G-01.md) |
| 승인 유효 시간 | 30분 | [E-01 승인 요청 만들기](E-01.md), [E-03 승인·거절 결정](E-03.md) |
| 비밀번호 실패 제한 | 5회 실패 시 대기 | [A-03 보관함 잠금 해제](A-03.md) |
| 복구 수단 형식 | 보안 실험 후 결정 | [A-02 보관함 최초 설정](A-02.md) |
| 외부 AI 제공자·모델 | 시험 메일로 비교 후 결정 | [C-03 외부 AI 전송 내용 미리보기](C-03.md), [C-04 요청 분석 실행](C-04.md) |
| Google OAuth 클라이언트 ID 배포 방식 | 개발용과 배포용 구분 | [F-01 Google 계정 연결 시작](F-01.md) |
| 마감 알림 시점 | 마감 24시간 전, 문서 만료 30일 전 | [I-01 알림 목록 조회](I-01.md) |
| 메일 검색 일정 키워드 묶음 | 일정·마감·기한·참가·안내·신청·접수·ICS 첨부 | [F-05 일정 관련 메일 검색](F-05.md) |
