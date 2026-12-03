-- RObY DB 추가 제안 (팀 확인 전 초안)
-- 적용 대상: db스키마/local_vault_schema.sql (user_version = 1)
-- 목적: 팀원 스키마의 표·제약은 그대로 두고, API 명세 44개에 필요한 열과 표만 추가한다.
-- 원칙
--   * 기존 표는 ALTER TABLE ADD COLUMN 만 쓴다. 표를 다시 만들거나 기존 CHECK 를 바꾸지 않는다.
--   * 이름이 *_ciphertext 인 칸은 앱이 AES-256-GCM 으로 암호화한 BLOB 이다.
--   * public_id 는 앱이 INSERT 때 항상 채우는 UUID v4. INTEGER PRIMARY KEY 는 마지막 행을 지우면
--     같은 번호가 다시 쓰일 수 있어 API ID 와 암호화 AAD 에 쓰지 않는다.
--   * 시각은 초 단위 UTC INTEGER, 날짜는 YYYY-MM-DD TEXT 로 팀원 스키마와 같게 한다.

PRAGMA foreign_keys = ON;
BEGIN IMMEDIATE;

-- 1. 보관함(A) ----------------------------------------------------------------
-- 비밀번호는 저장하지 않는다. scrypt(비밀번호, kdf_salt) 로 만든 KEK 로 DEK 를 감싼다.
CREATE TABLE vault_meta (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    public_id TEXT NOT NULL UNIQUE,
    kdf_salt BLOB NOT NULL CHECK (length(kdf_salt) >= 16),
    kdf_n INTEGER NOT NULL CHECK (kdf_n > 0),
    kdf_r INTEGER NOT NULL CHECK (kdf_r > 0),
    kdf_p INTEGER NOT NULL CHECK (kdf_p > 0),
    wrapped_dek BLOB NOT NULL CHECK (length(wrapped_dek) > 0),
    failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
    locked_until INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

-- profileRevision, calendarRevision
CREATE TABLE app_counters (
    name TEXT PRIMARY KEY CHECK (name IN ('profile', 'calendar')),
    value INTEGER NOT NULL DEFAULT 0 CHECK (value >= 0)
) STRICT;
INSERT INTO app_counters(name) VALUES ('profile'), ('calendar');

-- 2. 개인정보·문서(B) ----------------------------------------------------------
-- FORM = 프로필이 아니라 양식에서만 쓰는 칸(예: 작성일). personal_fields 에 저장하지 않는다.
ALTER TABLE field_types ADD COLUMN category TEXT NOT NULL DEFAULT 'ETC'
    CHECK (category IN ('BASIC', 'CONTACT', 'EDUCATION', 'CAREER', 'FINANCE', 'ETC', 'FORM'));

-- fieldId = field_code. CUSTOM 항목은 'CUSTOM:<uuid>' 코드를 field_types 에 하나씩 만들고
-- 사용자가 쓴 이름은 value_ciphertext 봉투 안에 둔다(field_types.label 에는 '직접 입력').
ALTER TABLE personal_fields ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0);
ALTER TABLE personal_fields ADD COLUMN valid_until TEXT;
ALTER TABLE personal_fields ADD COLUMN source_document_id INTEGER REFERENCES documents(id) ON DELETE SET NULL;
ALTER TABLE personal_fields ADD COLUMN confirmed_at INTEGER;

ALTER TABLE documents ADD COLUMN public_id TEXT;
ALTER TABLE documents ADD COLUMN current_version INTEGER NOT NULL DEFAULT 1 CHECK (current_version > 0);
ALTER TABLE documents ADD COLUMN size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0);
ALTER TABLE documents ADD COLUMN content_hmac BLOB;
ALTER TABLE documents ADD COLUMN updated_at INTEGER;
CREATE UNIQUE INDEX ux_documents_public ON documents(public_id);
CREATE INDEX ix_documents_hmac ON documents(content_hmac);

-- B-07: 현재 파일은 documents 에 두고, 교체할 때 이전 상태를 여기로 옮긴다.
-- (calendar_event_revisions 와 같은 방식. 같은 종류의 다른 발급본은 지금처럼 documents 에 따로 둔다.)
CREATE TABLE document_versions (
    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    version INTEGER NOT NULL CHECK (version > 0),
    file_ciphertext BLOB NOT NULL CHECK (length(file_ciphertext) > 0),
    metadata_ciphertext BLOB NOT NULL CHECK (length(metadata_ciphertext) > 0),
    content_hmac BLOB,
    size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
    issued_on TEXT,
    expires_on TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (document_id, version)
) STRICT;

-- 3. 출처·분석(C) --------------------------------------------------------------
CREATE TABLE sources (
    id INTEGER PRIMARY KEY,
    public_id TEXT NOT NULL UNIQUE,
    source_type TEXT NOT NULL
        CHECK (source_type IN ('MAIL_TEXT', 'MAIL_FILE', 'NOTICE_TEXT', 'NOTICE_FILE', 'MAIL_GMAIL',
                               'ICS', 'GOOGLE_CALENDAR')),
    calendar_source_id INTEGER NOT NULL REFERENCES calendar_sources(id),
    metadata_ciphertext BLOB NOT NULL CHECK (length(metadata_ciphertext) > 0),
    content_hmac BLOB NOT NULL UNIQUE,
    external_id_hmac BLOB UNIQUE,
    thread_hmac BLOB,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE INDEX ix_sources_thread ON sources(thread_hmac) WHERE thread_hmac IS NOT NULL;

CREATE TABLE source_blocks (
    source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    block_key TEXT NOT NULL,
    ordinal INTEGER NOT NULL CHECK (ordinal > 0),
    role TEXT NOT NULL DEFAULT 'BODY' CHECK (role IN ('BODY', 'SIGNATURE', 'RECIPIENTS', 'ATTACHMENT')),
    text_ciphertext BLOB NOT NULL CHECK (length(text_ciphertext) > 0),
    PRIMARY KEY (source_id, block_key),
    UNIQUE (source_id, ordinal)
) STRICT;

CREATE TABLE source_attachments (
    id INTEGER PRIMARY KEY,
    public_id TEXT NOT NULL UNIQUE,
    source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    metadata_ciphertext BLOB NOT NULL CHECK (length(metadata_ciphertext) > 0),
    size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
    content_ciphertext BLOB,
    imported_at INTEGER,
    CHECK ((content_ciphertext IS NULL) = (imported_at IS NULL))
) STRICT;

CREATE TABLE analysis_previews (
    id INTEGER PRIMARY KEY,
    public_id TEXT NOT NULL UNIQUE,
    source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    purposes TEXT NOT NULL,
    payload_ciphertext BLOB NOT NULL CHECK (length(payload_ciphertext) > 0),
    payload_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE TABLE analyses (
    id INTEGER PRIMARY KEY,
    public_id TEXT NOT NULL UNIQUE,
    source_id INTEGER NOT NULL REFERENCES sources(id),
    preview_id INTEGER NOT NULL UNIQUE REFERENCES analysis_previews(id),
    time_zone TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'PROCESSING', 'SUCCEEDED', 'FAILED')),
    template_id INTEGER REFERENCES form_templates(id),
    result_ciphertext BLOB,
    error_code TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    completed_at INTEGER,
    CHECK ((status IN ('SUCCEEDED', 'FAILED')) = (completed_at IS NOT NULL)),
    CHECK ((status = 'SUCCEEDED') = (result_ciphertext IS NOT NULL)),
    CHECK ((status = 'FAILED') = (error_code IS NOT NULL))
) STRICT;
CREATE INDEX ix_analyses_source ON analyses(source_id, created_at);

-- 4. 승인·실행·기록(E, I-03) ---------------------------------------------------
CREATE TABLE approvals (
    id INTEGER PRIMARY KEY,
    public_id TEXT NOT NULL UNIQUE,
    action_type TEXT NOT NULL
        CHECK (action_type IN ('DOCUMENT_DRAFT', 'CALENDAR_CREATE', 'CALENDAR_UPDATE', 'CALENDAR_DELETE')),
    analysis_id INTEGER REFERENCES analyses(id),
    status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'IN_USE', 'COMPLETED', 'INVALIDATED')),
    scope_ciphertext BLOB NOT NULL CHECK (length(scope_ciphertext) > 0),
    scope_hash TEXT NOT NULL,
    invalidated_reason TEXT,
    decision_reason_ciphertext BLOB,
    decided_at INTEGER,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    CHECK (status <> 'INVALIDATED' OR invalidated_reason IS NOT NULL),
    CHECK (decision_reason_ciphertext IS NULL OR status = 'REJECTED'),
    CHECK (status NOT IN ('APPROVED', 'REJECTED', 'IN_USE', 'COMPLETED') OR decided_at IS NOT NULL)
) STRICT;

-- 승인이 고정한 자료와 버전. 자료가 바뀌면 이 표로 무효가 될 승인을 찾는다.
CREATE TABLE approval_resources (
    approval_id INTEGER NOT NULL REFERENCES approvals(id) ON DELETE CASCADE,
    resource_type TEXT NOT NULL
        CHECK (resource_type IN ('PROFILE_FIELD', 'DOCUMENT', 'TEMPLATE', 'CANDIDATE', 'EVENT')),
    resource_id TEXT NOT NULL,
    resource_revision INTEGER NOT NULL CHECK (resource_revision > 0),
    PRIMARY KEY (approval_id, resource_type, resource_id)
) STRICT;
CREATE INDEX ix_approval_resources_lookup ON approval_resources(resource_type, resource_id);

-- operationId 하나 = 실행 한 번. 승인 하나로 성공한 실행도 한 번만 허용한다.
CREATE TABLE operations (
    operation_id TEXT PRIMARY KEY,
    approval_id INTEGER NOT NULL REFERENCES approvals(id),
    action_type TEXT NOT NULL,
    target_id TEXT,
    status TEXT NOT NULL CHECK (status IN ('RUNNING', 'SUCCEEDED', 'FAILED', 'RECONCILIATION_REQUIRED')),
    http_status INTEGER,
    result_ciphertext BLOB,
    started_at INTEGER NOT NULL DEFAULT (unixepoch()),
    finished_at INTEGER,
    CHECK ((status = 'RUNNING') = (finished_at IS NULL))
) STRICT;
CREATE UNIQUE INDEX ux_operations_one_active ON operations(approval_id)
    WHERE status IN ('RUNNING', 'SUCCEEDED', 'RECONCILIATION_REQUIRED');

-- 값은 넣지 않는다. used_fields 는 항목 코드의 JSON 배열.
CREATE TABLE audit_logs (
    id INTEGER PRIMARY KEY,
    public_id TEXT NOT NULL UNIQUE,
    occurred_at INTEGER NOT NULL DEFAULT (unixepoch()),
    actor TEXT NOT NULL CHECK (actor IN ('USER', 'SYSTEM', 'AI_TOOL')),
    channel TEXT NOT NULL CHECK (channel IN ('HTTP', 'MCP', 'INTERNAL')),
    action TEXT NOT NULL,
    result TEXT NOT NULL CHECK (result IN ('SUCCEEDED', 'FAILED', 'BLOCKED')),
    reason_code TEXT,
    approval_id INTEGER REFERENCES approvals(id),
    operation_id TEXT,
    target_type TEXT,
    target_id TEXT,
    used_fields TEXT NOT NULL DEFAULT '[]'
) STRICT;
CREATE INDEX ix_audit_logs_time ON audit_logs(occurred_at DESC, id DESC);
CREATE TRIGGER trg_audit_logs_no_update BEFORE UPDATE ON audit_logs
BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END;
CREATE TRIGGER trg_audit_logs_no_delete BEFORE DELETE ON audit_logs
BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END;

-- 5. 서류(D) -------------------------------------------------------------------
ALTER TABLE form_drafts ADD COLUMN public_id TEXT;
ALTER TABLE form_drafts ADD COLUMN analysis_id INTEGER REFERENCES analyses(id);
ALTER TABLE form_drafts ADD COLUMN approval_id INTEGER REFERENCES approvals(id);
ALTER TABLE form_drafts ADD COLUMN status TEXT NOT NULL DEFAULT 'CREATED'
    CHECK (status IN ('CREATED', 'EXPORTED'));
ALTER TABLE form_drafts ADD COLUMN file_ciphertext BLOB;
CREATE UNIQUE INDEX ux_form_drafts_public ON form_drafts(public_id);
CREATE INDEX ix_form_drafts_analysis ON form_drafts(analysis_id);

CREATE TABLE draft_exports (
    id INTEGER PRIMARY KEY,
    draft_id INTEGER NOT NULL REFERENCES form_drafts(id) ON DELETE CASCADE,
    file_name_ciphertext BLOB NOT NULL CHECK (length(file_name_ciphertext) > 0),
    exported_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

-- D-02 에서 사용자가 허용한 조회 범위. MCP 도구는 이 범위를 넓힐 수 없다.
CREATE TABLE preparation_checks (
    id INTEGER PRIMARY KEY,
    public_id TEXT NOT NULL UNIQUE,
    analysis_id INTEGER NOT NULL REFERENCES analyses(id),
    template_id INTEGER REFERENCES form_templates(id),
    scope_json TEXT NOT NULL,
    notify INTEGER NOT NULL CHECK (notify IN (0, 1)),
    checked_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX ix_preparation_checks_analysis ON preparation_checks(analysis_id, id DESC);

-- 6. Google 연결(F) ------------------------------------------------------------
CREATE TABLE connectors (
    connector_id TEXT PRIMARY KEY CHECK (connector_id IN ('google')),
    status TEXT NOT NULL CHECK (status IN ('NOT_CONNECTED', 'CONNECTING', 'CONNECTED', 'EXPIRED', 'ERROR')),
    granted_scopes TEXT NOT NULL DEFAULT '[]',
    account_ciphertext BLOB,
    token_ciphertext BLOB,
    connected_at INTEGER,
    last_used_at INTEGER,
    CHECK (status <> 'CONNECTED' OR token_ciphertext IS NOT NULL)
) STRICT;
INSERT INTO connectors(connector_id, status) VALUES ('google', 'NOT_CONNECTED');

-- 7. 일정(G, H) ----------------------------------------------------------------
-- 마감·준비 알림은 시각 한 점이지만 팀원 제약(start_utc < end_utc)에 맞춰 [t, t+60초) 로 저장하고
-- kind 로 구분한다. API 는 end = null 로 돌려주고 충돌 계산에서는 뺀다.
ALTER TABLE calendar_events ADD COLUMN public_id TEXT;
ALTER TABLE calendar_events ADD COLUMN kind TEXT NOT NULL DEFAULT 'EVENT'
    CHECK (kind IN ('DEADLINE', 'EVENT', 'REMINDER'));
ALTER TABLE calendar_events ADD COLUMN origin_candidate_id INTEGER REFERENCES event_candidates(id);
ALTER TABLE calendar_events ADD COLUMN deleted_at INTEGER;
CREATE UNIQUE INDEX ux_calendar_events_public ON calendar_events(public_id);
CREATE INDEX ix_calendar_events_active ON calendar_events(start_utc, end_utc) WHERE deleted_at IS NULL;

CREATE TABLE calendar_imports (
    id INTEGER PRIMARY KEY,
    public_id TEXT NOT NULL UNIQUE,
    source_id INTEGER NOT NULL REFERENCES sources(id),
    origin TEXT NOT NULL CHECK (origin IN ('ICS_FILE', 'ICS_URL', 'MAIL_ATTACHMENT', 'GOOGLE_CALENDAR')),
    result_json TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

-- API 상태 대응: PENDING_REVIEW = pending, EXCLUDED = dismissed, REGISTERED = applied 또는 linked_duplicate
ALTER TABLE event_candidates ADD COLUMN public_id TEXT;
ALTER TABLE event_candidates ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0);
ALTER TABLE event_candidates ADD COLUMN kind TEXT NOT NULL DEFAULT 'EVENT'
    CHECK (kind IN ('DEADLINE', 'EVENT', 'REMINDER'));
ALTER TABLE event_candidates ADD COLUMN change_type TEXT NOT NULL DEFAULT 'CREATE'
    CHECK (change_type IN ('CREATE', 'UPDATE', 'CANCEL'));
ALTER TABLE event_candidates ADD COLUMN confirmation_reasons TEXT NOT NULL DEFAULT '[]';
ALTER TABLE event_candidates ADD COLUMN last_check_ciphertext BLOB;
ALTER TABLE event_candidates ADD COLUMN analysis_id INTEGER REFERENCES analyses(id);
ALTER TABLE event_candidates ADD COLUMN import_id INTEGER REFERENCES calendar_imports(id);
CREATE UNIQUE INDEX ux_event_candidates_public ON event_candidates(public_id);
CREATE INDEX ix_event_candidates_analysis ON event_candidates(analysis_id);
CREATE INDEX ix_event_candidates_import ON event_candidates(import_id);

-- 자료의 앞뒤를 비교하는 값. ICS 는 SEQUENCE+DTSTAMP, Google 은 updated. 자릿수를 맞춘 문자열로 저장한다.
ALTER TABLE calendar_source_items ADD COLUMN latest_version_order TEXT;

CREATE TABLE event_candidate_history (
    candidate_id INTEGER NOT NULL REFERENCES event_candidates(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL CHECK (revision > 0),
    changed_by TEXT NOT NULL CHECK (changed_by IN ('USER', 'SYSTEM')),
    changed_at INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY (candidate_id, revision)
) STRICT;

-- 8. 알림(I) -------------------------------------------------------------------
-- 누락 여부는 팀원 설계대로 그때그때 계산한다. 이 표는 API 에 필요한 읽음 상태와 중복 방지용이다.
-- 조건이 충족되면 resolved_at 을 채우고 목록에서 뺀다.
CREATE TABLE notifications (
    id INTEGER PRIMARY KEY,
    public_id TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL
        CHECK (type IN ('MISSING_INFO', 'MISSING_ATTACHMENT', 'DEADLINE_SOON', 'DOCUMENT_EXPIRING',
                        'CALENDAR_CONFLICT', 'SOURCE_CHANGED', 'CONNECTOR_EXPIRED')),
    dedupe_key TEXT NOT NULL,
    payload_ciphertext BLOB NOT NULL CHECK (length(payload_ciphertext) > 0),
    status TEXT NOT NULL DEFAULT 'UNREAD' CHECK (status IN ('UNREAD', 'READ')),
    read_at INTEGER,
    resolved_at INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    CHECK ((status = 'READ') = (read_at IS NOT NULL))
) STRICT;
CREATE UNIQUE INDEX ux_notifications_open ON notifications(dedupe_key) WHERE resolved_at IS NULL;
CREATE INDEX ix_notifications_list ON notifications(status, id DESC) WHERE resolved_at IS NULL;

-- 9. 기본 데이터 ---------------------------------------------------------------
INSERT INTO field_types(code, label, category) VALUES
    ('NAME', '이름', 'BASIC'), ('BIRTH_DATE', '생년월일', 'BASIC'),
    ('PHONE', '연락처', 'CONTACT'), ('EMAIL', '이메일', 'CONTACT'), ('ADDRESS', '주소', 'CONTACT'),
    ('SCHOOL', '학교', 'EDUCATION'), ('STUDENT_ID', '학번', 'EDUCATION'), ('MAJOR', '전공', 'EDUCATION'),
    ('BANK_ACCOUNT', '계좌번호', 'FINANCE'), ('FORM_DATE', '작성일', 'FORM')
    ON CONFLICT(code) DO UPDATE SET category = excluded.category;
INSERT INTO document_types(code, label) VALUES
    ('ID_CARD', '신분증'), ('RESUME', '이력서'), ('CERTIFICATE', '증명서'), ('TRANSCRIPT', '성적증명서'),
    ('ASSIGNMENT', '과제'), ('PHOTO', '사진'), ('ETC', '기타')
    ON CONFLICT(code) DO NOTHING;

PRAGMA user_version = 2;
COMMIT;
