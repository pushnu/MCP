// 백엔드 응답 타입. src/*/responses.ts(백엔드)와 같은 모양으로 화면이 쓰는 것만 옮겼다.
// 백엔드 응답이 바뀌면 여기도 함께 고친다.

export type VaultStatus = "UNINITIALIZED" | "LOCKED" | "UNLOCKED";
export type GoogleConnectorStatus = "NOT_CONNECTED" | "CONNECTING" | "CONNECTED" | "EXPIRED" | "ERROR";

/** A-01 */
export interface StatusResponse {
  appVersion: string;
  vault: { initialized: boolean; status: VaultStatus; autoLockAt: string | null };
  connectors: { google: GoogleConnectorStatus };
  ai: { configured: boolean };
  serverTime: string;
}

/** A-03 */
export interface UnlockVaultResponse {
  status: "UNLOCKED";
  unlockedAt: string;
  autoLockAt: string;
}

/** F-03 */
export interface ConnectorItem {
  connectorId: string;
  status: GoogleConnectorStatus;
  accountEmail: string | null;
  grantedScopes: string[];
  features: { gmailRead: boolean; calendarRead: boolean };
  connectedAt: string | null;
  lastUsedAt: string | null;
}

/** F-01 */
export interface ConnectResponse {
  connectorId: string;
  status: "CONNECTING";
  authUrl: string;
  expiresIn: number;
}

/** F-05 */
export interface MailItem {
  messageId: string;
  threadId: string;
  subject: string;
  from: { name: string | null; email: string | null };
  receivedAt: string;
  snippet: string;
  hasAttachments: boolean;
  hasIcs: boolean;
  importedSourceId: string | null;
}

export interface MailList {
  items: MailItem[];
  nextCursor: string | null;
  appliedQuery: string;
}

/** F-06 */
export interface ImportMailResponse {
  sourceId: string;
  title: string;
  attachments: { attachmentId: string; fileName: string; mimeType: string; imported: boolean }[];
  icsAttachmentIds: string[];
  alreadyExists: boolean;
}

/** C-02 */
export interface SourceDetail {
  sourceId: string;
  sourceType: string;
  title: string;
  sender: { name: string | null; email: string | null } | null;
  receivedAt: string | null;
  blocks: { blockId: string; order: number; text: string }[];
  attachments: { attachmentId: string; fileName: string; mimeType: string; sizeBytes: number; imported: boolean }[];
  gmail: { messageId: string; threadId: string } | null;
  analysisIds: string[];
}

/** C-03 */
export interface PreviewResponse {
  previewId: string;
  provider: string;
  model: string;
  payload: { blocks: { blockId: string; text: string }[] };
  redactions: { type: string; count: number }[];
  excluded: { signature: boolean; recipients: boolean; attachments: boolean };
  estimatedInputTokens: number;
  payloadHash: string;
  expiresAt: string;
}

export type AnalysisStatus = "QUEUED" | "PROCESSING" | "SUCCEEDED" | "FAILED";

/** C-04 */
export interface CreateAnalysisResponse {
  analysisId: string;
  status: AnalysisStatus;
}

/** C-05 */
export interface AnalysisResponse {
  analysisId: string;
  status: AnalysisStatus;
  sourceId: string;
  eventCandidates: {
    candidateId: string;
    kind: string;
    title: string;
    start: string | null;
    end: string | null;
    needsConfirmation: boolean;
  }[];
  error: { code: string; message: string } | null;
}

export type CandidateKind = "DEADLINE" | "EVENT" | "REMINDER";
export type CandidateStatus = "PENDING_REVIEW" | "EXCLUDED" | "REGISTERED";

/** G-03 */
export interface CandidateItem {
  candidateId: string;
  revision: number;
  kind: CandidateKind;
  changeType: "CREATE" | "UPDATE" | "CANCEL";
  title: string;
  start: string | null;
  end: string | null;
  allDay: boolean;
  timeZone: string | null;
  location: string | null;
  status: CandidateStatus;
  needsConfirmation: boolean;
  confirmationReasons: string[];
  origin: { type: "ANALYSIS" | "ICS" | "GOOGLE_CALENDAR"; sourceId: string | null; analysisId: string | null };
  registeredEventId: string | null;
  lastCheck: { verdict: string; checkedAt: string } | null;
  createdAt: string;
}

export interface CandidateList {
  items: CandidateItem[];
  nextCursor: string | null;
}

export interface CandidateConflict {
  eventId: string | null;
  candidateId: string | null;
  title: string;
  start: string | null;
  end: string | null;
  overlapMinutes: number;
}

/** G-04 */
export interface CandidateDetail extends Omit<CandidateItem, "lastCheck"> {
  description: string | null;
  /** UPDATE·CANCEL 후보의 대상 일정 */
  relatedEventId: string | null;
  /** UPDATE 후보의 변경 전후 */
  diff: { field: string; before: string | boolean | null; after: string | boolean | null }[] | null;
  evidence: { blockId: string; quote: string }[];
  lastCheck: {
    verdict: string;
    checkedAt: string;
    duplicates: { eventId: string | null; candidateId: string | null; reason: string }[];
    conflicts: CandidateConflict[];
  } | null;
}

/** G-05 */
export interface UpdateCandidateResponse {
  candidateId: string;
  revision: number;
  status: CandidateStatus;
  needsConfirmation: boolean;
  confirmationReasons: string[];
}

/** G-06 */
export interface CheckResponse {
  results: {
    candidateId: string;
    candidateRevision: number;
    verdict: "OK" | "DUPLICATE" | "NEEDS_CONFIRMATION" | "CONFLICT";
    duplicates: { eventId: string | null; candidateId: string | null; reason: string }[];
    conflicts: CandidateConflict[];
  }[];
}

/** H-02 */
export interface EventItem {
  eventId: string;
  revision: number;
  kind: CandidateKind;
  title: string;
  start: string;
  end: string | null;
  allDay: boolean;
  timeZone: string;
  location: string | null;
  description: string | null;
  origin: { type: "CANDIDATE" | "MANUAL"; candidateId: string | null; sourceId: string | null };
}

export interface EventList {
  items: EventItem[];
  calendarRevision: number;
  nextCursor: string | null;
}

/** E-01 */
export interface CalendarChange {
  candidateId: string | null;
  eventId: string | null;
  before: EventValues | null;
  after: EventValues | null;
  conflictNote: string | null;
}

export interface EventValues {
  title: string;
  kind: string;
  start: string | null;
  end: string | null;
  allDay: boolean;
  timeZone: string | null;
  location: string | null;
}

export interface ApprovalResponse {
  approvalId: string;
  status: string;
  actionType: string;
  purpose: string;
  summary: {
    usedFields: string[];
    resources: string[];
    output: string;
    externalTransfer: string;
    calendarChanges: CalendarChange[] | null;
  };
  scopeHash: string;
  expiresAt: string;
}

/** E-03 */
export interface DecisionResponse {
  approvalId: string;
  status: "APPROVED" | "REJECTED";
}

/** H-01 */
export interface CreateEventsResponse {
  approvalId: string;
  results: {
    candidateId: string;
    status: "CREATED" | "SKIPPED_DUPLICATE" | "BLOCKED_CONFLICT" | "BLOCKED_STALE" | "ALREADY_REGISTERED";
    eventId: string | null;
    reason: string | null;
  }[];
  createdCount: number;
}

/** G-02 */
export interface ImportResponse {
  importId: string;
  totalEvents: number;
  createdCandidates: number;
  updatedCandidates: number;
  skippedDuplicates: number;
  cancelledEvents: number;
}

/** B-05 */
export interface DocumentItem {
  documentId: string;
  title: string;
  docType: string;
  fileName: string;
  mimeType: string;
  currentVersion: number;
  sizeBytes: number;
  updatedAt: string;
  trashedAt: string | null;
}

/** B-06 */
export interface DocumentDetail extends Omit<DocumentItem, "sizeBytes"> {
  issuedAt: string | null;
  expiresAt: string | null;
  tags: string[];
  integrity: "OK" | "FAILED" | "NOT_CHECKED";
  versions: { version: number; sizeBytes: number; note: string | null; createdAt: string }[];
  linkedProfileFieldIds: string[];
  createdAt: string;
}

export interface DocumentList {
  items: DocumentItem[];
  nextCursor: string | null;
}

/** B-04 */
export interface CreateDocumentsResponse {
  results: { index: number; fileName: string; status: "STORED" | "FAILED"; error: { message: string } | null }[];
  storedCount: number;
  failedCount: number;
}

/** I-03 */
export interface AuditLogItem {
  logId: string;
  occurredAt: string;
  actor: "USER" | "SYSTEM" | "AI_TOOL";
  channel: "HTTP" | "MCP";
  action: string;
  result: "SUCCEEDED" | "FAILED" | "BLOCKED";
  reasonCode: string | null;
  target: { type: string; id: string | null } | null;
  message: string;
}

export interface AuditLogList {
  items: AuditLogItem[];
  nextCursor: string | null;
}

// B-01~B-03 개인정보 항목

export interface ProfileField {
  fieldId: string;
  key: string;
  label: string;
  category: string;
  value: string;
  masked: boolean;
  sourceDocumentId: string | null;
  validUntil: string | null;
  revision: number;
  confirmedAt: string;
  updatedAt: string;
}

export interface ProfileList {
  items: ProfileField[];
  profileRevision: number;
}

export interface SaveFieldItem {
  fieldId: string | null;
  key: string;
  label: string | null;
  category: string;
  value: string;
  validUntil: string | null;
  revision: number | null;
}

export interface SaveFieldsResponse {
  items: { fieldId: string; key: string; revision: number; result: "CREATED" | "UPDATED" | "UNCHANGED" }[];
  profileRevision: number;
  invalidatedApprovals: string[];
}

export interface AddVersionResponse {
  documentId: string;
  version: number;
  previousVersion: number;
  invalidatedApprovals: string[];
  affectedAnalyses: string[];
}

/** C-01 */
export interface CreateSourceResponse {
  sourceId: string;
  sourceType: string;
  title: string;
  blockCount: number;
  alreadyExists: boolean;
}

/** G-01 (G-02 응답에 출처·오류가 더 있다) */
export interface IcsImportResponse extends ImportResponse {
  origin: "ICS_FILE" | "ICS_URL" | "MAIL_ATTACHMENT";
  sourceId: string;
  candidateIds: string[];
  errors: { uid: string | null; reason: string }[];
}

/** D-01 */
export interface TemplateItem {
  templateId: string;
  name: string;
  version: number;
  format: "DOCX";
  fields: { fieldKey: string; label: string; required: boolean; profileKey: string | null }[];
}

export type GroupStatus = "READY" | "NOT_READY" | "CHECK_NEEDED" | "NOT_REQUIRED";

export interface PreparationInputItem {
  requirementId: string;
  key: string | null;
  label: string;
  required: boolean;
  status: "READY" | "MISSING" | "EXPIRED" | "OUT_OF_SCOPE";
  profileFieldId: string | null;
  maskedValue: string | null;
  usedInFormIds: string[];
}

export interface PreparationAttachmentItem {
  requirementId: string;
  name: string;
  docType: string;
  required: boolean;
  status: "READY" | "MISSING" | "EXPIRED" | "ISSUE_TOO_OLD" | "OUT_OF_SCOPE";
  documentId: string | null;
  documentVersion: number | null;
  expiresAt: string | null;
  issuedAt: string | null;
  maxIssueAgeDays: number | null;
}

export interface PreparationGroup<T> {
  status: GroupStatus;
  readyCount: number;
  missingCount: number;
  items: T[];
}

/** D-02 */
export interface PreparationResponse {
  checkId: string;
  analysisId: string;
  overall: "READY" | "PARTIALLY_READY" | "NOT_READY";
  inputInfo: PreparationGroup<PreparationInputItem>;
  attachments: PreparationGroup<PreparationAttachmentItem>;
  forms: {
    requirementId: string | null;
    name: string;
    templateId: string | null;
    status: "TO_BE_DRAFTED" | "DRAFTED" | "NO_TEMPLATE";
    draftId: string | null;
    inputRequirementIds: string[];
  }[];
  notifications: { notificationId: string; type: string; title: string }[];
  checkedAt: string;
}

/** D-03 */
export interface CreateDraftResponse {
  draftId: string;
  analysisId: string | null;
  templateId: string;
  templateVersion: number;
  status: "CREATED";
  filledFields: { fieldKey: string; label: string; maskedValue: string }[];
  emptyFields: { fieldKey: string; label: string; reason: string }[];
  approvalId: string;
  alreadyProcessed?: boolean;
  createdAt: string;
}

/** D-04 */
export interface DraftDetail {
  draftId: string;
  analysisId: string | null;
  approvalId: string;
  templateId: string;
  templateVersion: number;
  status: "CREATED" | "EXPORTED";
  fields: {
    fieldKey: string;
    label: string;
    value: string | null;
    masked: boolean;
    source: { profileFieldId: string; revision: number } | null;
  }[];
  emptyFields: { fieldKey: string; label: string; reason: string }[];
  missing: { type: "INPUT" | "ATTACHMENT"; requirementId: string; label: string; reason: string }[];
  exports: { fileName: string; exportedAt: string }[];
  createdAt: string;
}

/** I-01 */
export interface NotificationItem {
  notificationId: string;
  type: string;
  title: string;
  message: string | null;
  target: { type: string; id: string | null; analysisId: string | null } | null;
  dueAt: string | null;
  status: "UNREAD" | "READ";
  createdAt: string;
}

export interface NotificationList {
  items: NotificationItem[];
  unreadCount: number;
  nextCursor: string | null;
}

/** I-02 */
export interface UpdateNotificationResponse {
  notificationId: string;
  status: "UNREAD" | "READ";
  readAt: string | null;
  unreadCount: number;
}

/** H-03 */
export interface UpdateEventResponse {
  eventId: string;
  revision: number;
  changedFields: string[];
  fromCandidateId: string | null;
  calendarRevision: number;
  updatedAt: string;
}
