

PRAGMA foreign_keys = ON;
BEGIN IMMEDIATE;

-- Personal information and documents ----------------------------------------
CREATE TABLE field_types (
    code TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    CHECK (length(trim(code)) > 0)
) STRICT;

CREATE TABLE personal_fields (
    field_code TEXT PRIMARY KEY REFERENCES field_types(code),
    value_ciphertext BLOB NOT NULL CHECK (length(value_ciphertext) > 0),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE TABLE document_types (
    code TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    CHECK (length(trim(code)) > 0)
) STRICT;

-- Store the file in SQLite so inserting/deleting a document is atomic.
-- file_ciphertext contains bytes; metadata_ciphertext contains filename/MIME.
-- Multiple issuances of the same document type can coexist.
CREATE TABLE documents (
    id INTEGER PRIMARY KEY,
    document_type_code TEXT NOT NULL REFERENCES document_types(code),
    file_ciphertext BLOB NOT NULL CHECK (length(file_ciphertext) > 0),
    metadata_ciphertext BLOB NOT NULL CHECK (length(metadata_ciphertext) > 0),
    issued_on TEXT,
    expires_on TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    CHECK (issued_on IS NULL OR expires_on IS NULL OR issued_on <= expires_on)
) STRICT;

CREATE INDEX ix_documents_type_issued
    ON documents(document_type_code, issued_on DESC);

-- Form templates and drafts -------------------------------------------------
CREATE TABLE form_templates (
    id INTEGER PRIMARY KEY,
    code TEXT NOT NULL CHECK (length(trim(code)) > 0),
    version INTEGER NOT NULL CHECK (version > 0),
    title TEXT NOT NULL,
    UNIQUE (code, version)
) STRICT;

-- A target key identifies an input field or attachment slot within one version.
-- The app resolves the bundled template asset by (code, version).
-- Published templates and requirements are treated as immutable by the app.
CREATE TABLE form_requirements (
    id INTEGER PRIMARY KEY,
    template_id INTEGER NOT NULL REFERENCES form_templates(id),
    target_key TEXT NOT NULL CHECK (length(trim(target_key)) > 0),
    field_code TEXT REFERENCES field_types(code),
    document_type_code TEXT REFERENCES document_types(code),
    is_required INTEGER NOT NULL DEFAULT 1 CHECK (is_required IN (0, 1)),
    max_issue_age_days INTEGER CHECK (max_issue_age_days >= 0),
    UNIQUE (template_id, target_key),
    CHECK ((field_code IS NULL) <> (document_type_code IS NULL)),
    CHECK (max_issue_age_days IS NULL OR document_type_code IS NOT NULL)
) STRICT;

-- Draft input envelope holds the materialized text values, including edits.
-- Attachments are resolved from the vault at generation time using requirements.
CREATE TABLE form_drafts (
    id INTEGER PRIMARY KEY,
    template_id INTEGER NOT NULL REFERENCES form_templates(id),
    input_ciphertext BLOB CHECK (length(input_ciphertext) > 0),
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE INDEX ix_form_drafts_template ON form_drafts(template_id);

-- Missing-data checks on draft open/update/generate:
-- For each mandatory input, use the draft value if present or try the vault.
-- A required field with no usable value is missing. Recheck after decrypting.
-- For an attachment, find a document of the required type. Use the local date:
-- expires_on is inclusive. Dated issuances must be no later than today.
-- If max_issue_age_days is set, issued_on must exist and be within that window.
-- Notify in the app from the current validation result. A newly added document
-- can clear the notice without updating any notification record.

-- Calendar ------------------------------------------------------------------
CREATE TABLE calendar_sources (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('mail', 'notice', 'api', 'ics')),
    source_key TEXT NOT NULL CHECK (length(trim(source_key)) > 0),
    UNIQUE (kind, source_key)
) STRICT;

CREATE TABLE calendar_events (
    id INTEGER PRIMARY KEY,
    payload_ciphertext BLOB NOT NULL CHECK (length(payload_ciphertext) > 0),
    start_utc INTEGER NOT NULL,
    end_utc INTEGER NOT NULL,
    time_zone TEXT NOT NULL CHECK (length(trim(time_zone)) > 0),
    all_day_start_on TEXT,
    all_day_end_on TEXT,
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
    CHECK (start_utc < end_utc),
    CHECK ((all_day_start_on IS NULL) = (all_day_end_on IS NULL)),
    CHECK (all_day_start_on IS NULL OR all_day_start_on < all_day_end_on)
) STRICT;

CREATE INDEX ix_calendar_events_start ON calendar_events(start_utc);

-- One source item per candidate event, even when one mail/notice has many.
-- Use a stable per-event key scoped to the source (e.g. ICS UID + recurrence ID).
-- Use opaque identifiers. The connector must retain IDs across source updates.
-- Several source items may point to one event after the user links duplicates.
CREATE TABLE calendar_source_items (
    id INTEGER PRIMARY KEY,
    source_id INTEGER NOT NULL REFERENCES calendar_sources(id),
    item_key TEXT NOT NULL CHECK (length(trim(item_key)) > 0),
    linked_event_id INTEGER REFERENCES calendar_events(id),
    latest_version_key TEXT, -- maintained with candidate ingestion in one transaction
    UNIQUE (source_id, item_key)
) STRICT;

CREATE INDEX ix_calendar_source_items_event ON calendar_source_items(linked_event_id);

-- version_key identifies a stable source version, independent of ciphertext.
-- Ingestion updates latest_version_key when a newer authoritative version arrives.
-- Unordered historical imports must not advance the pointer.
-- A NULL time interval is allowed while dates are being clarified in review.
-- For an update, store the base revision the user actually reviewed.
CREATE TABLE event_candidates (
    id INTEGER PRIMARY KEY,
    source_item_id INTEGER NOT NULL REFERENCES calendar_source_items(id),
    version_key TEXT NOT NULL CHECK (length(trim(version_key)) > 0),
    payload_ciphertext BLOB NOT NULL CHECK (length(payload_ciphertext) > 0),
    start_utc INTEGER,
    end_utc INTEGER,
    time_zone TEXT CHECK (length(trim(time_zone)) > 0),
    all_day_start_on TEXT,
    all_day_end_on TEXT,
    target_event_id INTEGER REFERENCES calendar_events(id),
    base_event_revision INTEGER CHECK (base_event_revision > 0),
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'applied', 'linked_duplicate', 'dismissed')),
    result_event_id INTEGER REFERENCES calendar_events(id),
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    reviewed_at INTEGER,
    UNIQUE (source_item_id, version_key),
    CHECK ((start_utc IS NULL) = (end_utc IS NULL)),
    CHECK ((start_utc IS NULL) = (time_zone IS NULL)),
    CHECK (start_utc IS NULL OR start_utc < end_utc),
    CHECK ((all_day_start_on IS NULL) = (all_day_end_on IS NULL)),
    CHECK (all_day_start_on IS NULL OR all_day_start_on < all_day_end_on),
    CHECK (all_day_start_on IS NULL OR start_utc IS NOT NULL),
    CHECK ((target_event_id IS NULL) = (base_event_revision IS NULL)),
    CHECK ((status = 'pending') = (reviewed_at IS NULL)),
    CHECK ((status IN ('applied', 'linked_duplicate')) = (result_event_id IS NOT NULL)),
    CHECK (status <> 'applied' OR start_utc IS NOT NULL),
    CHECK (status <> 'applied' OR target_event_id IS NULL
           OR target_event_id = result_event_id)
) STRICT;

CREATE INDEX ix_event_candidates_review ON event_candidates(status, created_at, id);

-- Store the previous editable state before incrementing the event revision.
-- Manual edits use the same history path with no candidate ID.
CREATE TABLE calendar_event_revisions (
    event_id INTEGER NOT NULL REFERENCES calendar_events(id),
    revision INTEGER NOT NULL CHECK (revision > 0),
    previous_state_ciphertext BLOB NOT NULL CHECK (length(previous_state_ciphertext) > 0),
    caused_by_candidate_id INTEGER UNIQUE REFERENCES event_candidates(id),
    replaced_at INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY (event_id, revision)
) STRICT;

-- Service transaction for approval (BEGIN IMMEDIATE):
-- 1. Reread the candidate and current source link; return the saved result
--    if already applied/linked. Reject dismissed candidates and pending versions
--    other than calendar_source_items.latest_version_key.
-- 2. Verify any target matches the current source link where applicable.
--    Verify the reviewed revision. Recheck duplicates and interval overlaps:
--      existing.start_utc < candidate.end_utc
--      AND existing.end_utc > candidate.start_utc
--    Exclude the target event itself when checking an update.
--    The connector supplies current source versions. Do not apply an older
--    pending version once a newer one is known. Conflict handling is in the UI.
-- 3. Insert a new event, update the target and archive its prior revision,
--    or link a confirmed duplicate to its existing event without editing it.
-- 4. Save the source link and candidate result/status, then COMMIT together.
--    Manual edits also check the base revision and archive the prior state.
-- Normalize all-day local dates into UTC bounds using the event time zone.
-- For approximate duplicate detection, compare decrypted titles and times in app.

PRAGMA user_version = 1;
COMMIT;

