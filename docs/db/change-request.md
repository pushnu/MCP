# DB 변경 요청 (DB 담당 확인용)

API 명세 44개를 구현하려면 `src/db/migrations/001_local_vault_schema.sql`에 추가가 필요한 것들이다. **원본 SQL은 수정하지 않았고**, 추가분을 [002_api_alignment.sql](../../src/db/migrations/002_api_alignment.sql)로 제안한다. 기존 표·CHECK·인덱스는 바꾸지 않고 열과 표만 더한다.

검증: 메모리 DB에 원본 → 002 순서로 실행해 표 30개(기존 12 + 추가 18), 외래 키·무결성 검사 정상, 기존 자료 보존, 중간 실패 시 전체 되돌림을 확인했다.

주의: 열이 늘어나므로 `INSERT INTO 표 VALUES (...)`처럼 **열 이름 없이 쓴 INSERT는 실패한다.** 이미 만든 코드나 시드 데이터가 있으면 열 이름을 적어야 한다.

## 1. 기존 표에 더하는 열

| 표 | 추가 열 | 필요한 이유 | API |
| --- | --- | --- | --- |
| field_types | category | 분류별 조회와 조회 범위. FORM은 작성일처럼 개인정보가 아닌 칸 | B-01, D-01, D-02 |
| personal_fields | revision, valid_until, source_document_id, confirmed_at | 동시 수정 방지, 유효기간, 근거 문서 | B-01~03 |
| documents | public_id, current_version, size_bytes, content_hmac, updated_at | 번호 재사용 방지, 버전 교체, 중복 파일 확인 | B-04~08 |
| form_drafts | public_id, analysis_id, approval_id, status, file_ciphertext | 승인과 연결된 초안, DOCX 보관 | D-03~05 |
| calendar_events | public_id, kind, origin_candidate_id, deleted_at | 마감·행사 구분, 기록을 남기는 삭제 | H-01~04 |
| calendar_source_items | latest_version_order | 예전 자료가 새 일정을 덮지 않게 앞뒤 비교 | G-01, G-02 |
| event_candidates | public_id, revision, kind, change_type, confirmation_reasons, last_check_ciphertext, analysis_id, import_id | 후보 수정·취소 안내·확인 사유·검사 결과 | G-03~06 |

## 2. 새 표

| 표 | 용도 | API |
| --- | --- | --- |
| vault_meta, app_counters | 비밀번호로 감싼 키, 실패 횟수, 전체 버전 | A, B, H |
| document_versions | 교체 전 파일 | B-06~08 |
| sources, source_blocks, source_attachments | 메일·공지 본문과 첨부 | C, F-06 |
| analysis_previews, analyses | 전송 내용과 분석 결과 | C-03~05 |
| approvals, approval_resources, operations | 승인, 고정한 버전, 중복 실행 방지 | E, D-03, H |
| audit_logs | 승인·실행·차단 기록(수정·삭제 트리거로 차단) | I-03 |
| draft_exports, preparation_checks | 내보내기 이력, 사용자가 허용한 조회 범위 | D |
| connectors | Google 연결과 토큰 | F |
| calendar_imports, event_candidate_history | 수집 결과, 후보 수정 이력 | G |
| notifications | 읽음 상태와 중복 방지. 누락 여부 자체는 원본 설계대로 매번 계산 | I-01, I-02 |

## 3. 원본 설계를 그대로 살린 부분

- 누락 판정은 `form_requirements`로만 한다(입력/첨부 구분, 발급일 조건, 만료일 당일 포함).
- 조건에 맞는 문서를 추가하면 안내가 해제된다.
- 같은 종류의 증명서 여러 발급본은 각각 보관한다. 버전 교체(B-07)는 **같은 문서를 고쳐 올릴 때만** 쓴다.
- 일정은 후보로 저장하고 승인 때 다시 검사한다. 변경 전 상태는 `calendar_event_revisions`에 남긴다.
- 정확히 같은 출처 항목은 `linked_duplicate`로 연결한다.

## 4. DB 담당과 확인할 것

| # | 질문 | 계획에 쓴 가정 |
| --- | --- | --- |
| 1 | 마감은 시각 한 점인데 `start_utc < end_utc` 때문에 저장할 수 없다. 1분 구간으로 저장해도 되는가? | `[t, t+60초)` + kind='DEADLINE' |
| 2 | 일정 삭제는 출처·이력이 참조해 행 삭제가 거부된다. `deleted_at`으로 처리해도 되는가? | 소프트 삭제 |
| 3 | CUSTOM 개인정보를 여러 개 두려면 field_code가 달라야 한다. `CUSTOM:<uuid>` 코드를 추가해도 되는가? | 추가. 사용자가 쓴 이름은 암호문 안에 둠 |
| 4 | `issued_on`·`expires_on`은 `2026/12/1` 같은 형식도 저장된다(실행해 확인). DB에서도 막을 것인가? | 앱에서 검사 |
| 5 | 초안을 '열거나 수정할 때' 누락을 계산하는 설계인데 API에는 초안 수정이 없다. 추가할 것인가? | 이번에는 조회(D-04) 때 계산, 수정 API는 후속 |
| 6 | 새로 수집한 버전이 오면 이전 pending 후보를 `dismissed`로 바꿔도 되는가? | 바꿈 |
| 7 | 시간·출처가 비슷할 뿐인 중복을 사용자가 직접 '같은 일정'으로 연결하는 기능을 API에 넣을 것인가? | 이번에는 넣지 않음 |
| 8 | 큰 파일(20MB)이 DB 안에 쌓이면 DB 파일과 백업이 커진다. 파일 크기 제한을 더 낮출 것인가? | 파일당 20MB |

## 5. 보충 (2026-12-09): 003_document_trash.sql

데스크톱 화면의 '휴지통'([B-10](../api/B-10.md)·[B-11](../api/B-11.md))에 필요하다. 001·002는 고치지 않고 003으로 열 하나와 인덱스만 더한다.

| 표 | 추가 | 필요한 이유 | API |
| --- | --- | --- | --- |
| documents | trashed_at INTEGER (초 단위 UTC, null이면 휴지통 밖) | 지우지 않고 숨겼다가 복원 | B-05, B-10, B-11 |
| documents | ix_documents_trashed (trashed_at) | 휴지통 목록 | B-05 |

일정 직접 작성([G-07](../api/G-07.md))은 새 열 없이 calendar_sources(kind `api`, source_key `manual`)를 쓴다.

DB 담당과 확인할 것:

| # | 질문 | 가정 |
| --- | --- | --- |
| 9 | 휴지통을 열 하나(trashed_at)로 두어도 되는가? 행을 다른 표로 옮기지 않는다 | 열 하나 |
| 10 | 직접 쓴 일정의 출처 종류를 `api`로 두어도 되는가? CHECK에 `manual`이 없다 | `api` + source_key `manual` |

---

[← 구현 계획 메인으로](../plan/README.md)
