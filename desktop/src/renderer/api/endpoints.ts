import { bridge, type DocumentFile } from "./bridge";
import { call, seg, unwrap } from "./client";
import type {
  AddVersionResponse,
  AnalysisResponse,
  ApprovalResponse,
  AuditLogList,
  CandidateDetail,
  CandidateList,
  CandidateStatus,
  CheckResponse,
  ConnectResponse,
  ConnectorItem,
  CreateAnalysisResponse,
  CreateDocumentsResponse,
  CreateEventsResponse,
  CreateDraftResponse,
  CreateSourceResponse,
  DecisionResponse,
  DocumentDetail,
  DocumentList,
  DraftDetail,
  EventItem,
  EventList,
  IcsImportResponse,
  NotificationList,
  PreparationResponse,
  TemplateItem,
  UpdateEventResponse,
  UpdateNotificationResponse,
  ImportMailResponse,
  ImportResponse,
  MailList,
  PreviewResponse,
  ProfileList,
  SaveFieldItem,
  SaveFieldsResponse,
  SourceDetail,
  StatusResponse,
  UnlockVaultResponse,
  UpdateCandidateResponse,
} from "./types";

export const TIME_ZONE = "Asia/Seoul";

// A. 앱·보관함
export const getStatus = () => call<StatusResponse>("GET", "/system/status");
export const setupVault = (password: string, passwordConfirm: string) =>
  call<unknown>("POST", "/vault/setup", { body: { password, passwordConfirm } });
export const unlockVault = (password: string) =>
  call<UnlockVaultResponse>("POST", "/vault/unlock", { body: { password } });
export const lockVault = () => call<unknown>("POST", "/vault/lock", { body: {} });

// B. 개인정보 항목
export const listProfileFields = (reveal = false, keys?: string[]) =>
  call<ProfileList>("GET", "/profile/fields", { query: { reveal, keys: keys?.join(",") } });
export const saveProfileFields = (items: SaveFieldItem[]) =>
  call<SaveFieldsResponse>("PUT", "/profile/fields", { body: { items } });
export const deleteProfileField = (fieldId: string, revision: number) =>
  call<unknown>("DELETE", `/profile/fields/${seg(fieldId)}`, { query: { revision } });

// B. 내 자료
export const listDocuments = (cursor?: string, inTrash = false) =>
  call<DocumentList>("GET", "/vault/documents", { query: { limit: 100, cursor, inTrash } });
export const getDocument = (documentId: string) =>
  call<DocumentDetail>("GET", `/vault/documents/${seg(documentId)}`, { query: { verify: true } });
export const trashDocument = (documentId: string, currentVersion: number) =>
  call<{ documentId: string; trashedAt: string }>("POST", `/vault/documents/${seg(documentId)}/trash`, {
    body: { currentVersion },
  });
export const restoreDocument = (documentId: string, currentVersion: number) =>
  call<{ documentId: string; restored: boolean }>("POST", `/vault/documents/${seg(documentId)}/restore`, {
    body: { currentVersion },
  });
/** B-07 새 버전. 파일은 Main이 고르게 한다. 취소하면 null */
export async function addDocumentVersion(
  documentId: string,
  currentVersion: number,
): Promise<AddVersionResponse | null> {
  const r = await bridge().addDocumentVersion(seg(documentId), currentVersion);
  if ("canceled" in r) return null;
  return unwrap<AddVersionResponse>(r);
}
/** B-09 미리보기. 실패면 ApiFailure를 던진다. */
export async function documentFile(documentId: string): Promise<DocumentFile> {
  const r = await bridge().documentFile(seg(documentId));
  if ("bytes" in r) return r;
  return unwrap<never>(r);
}
/** B-09 내보내기. 저장 위치는 Main이 묻는다. 취소하면 null, 저장하면 저장한 파일 이름 */
export async function exportDocument(documentId: string, fileName: string): Promise<string | null> {
  const r = await bridge().exportDocument(seg(documentId), fileName);
  if ("canceled" in r) return null;
  return unwrap<{ fileName: string }>(r).fileName;
}
export const deleteDocument = (documentId: string, currentVersion: number) =>
  call<unknown>("DELETE", `/vault/documents/${seg(documentId)}`, { query: { currentVersion } });
/** 파일 고르기는 Main이 연다. 취소하면 null. */
export async function addDocuments(): Promise<CreateDocumentsResponse | null> {
  const result = await bridge().addDocuments();
  if ("canceled" in result) return null;
  return unwrap<CreateDocumentsResponse>(result);
}

// C. 출처·분석
export const getSource = (sourceId: string) => call<SourceDetail>("GET", `/sources/${seg(sourceId)}`);
export const previewAnalysis = (sourceId: string) =>
  call<PreviewResponse>("POST", `/sources/${seg(sourceId)}/analysis-preview`, { body: { purposes: ["EVENTS"] } });
export const createAnalysis = (sourceId: string, preview: PreviewResponse) =>
  call<CreateAnalysisResponse>("POST", "/analyses", {
    body: {
      sourceId,
      previewId: preview.previewId,
      payloadHash: preview.payloadHash,
      confirmTransfer: true,
      timeZone: TIME_ZONE,
    },
  });
export const getAnalysis = (analysisId: string) => call<AnalysisResponse>("GET", `/analyses/${seg(analysisId)}`);

// F. Google 연결·메일
export const listConnectors = () => call<{ items: ConnectorItem[] }>("GET", "/connectors");
export const connectGoogle = (features: ("GMAIL_READ" | "CALENDAR_READ")[]) =>
  call<ConnectResponse>("POST", "/connectors/google/connect", { body: { features } });
export const disconnectGoogle = () => call<unknown>("DELETE", "/connectors/google", { body: {} });
export const openGoogleAuth = (url: string) => bridge().openGoogleAuth(url);
export const searchMail = (q: {
  keywords?: string;
  hasAttachment?: boolean;
  scheduleOnly?: boolean;
  cursor?: string;
}) =>
  call<MailList>("GET", "/mail/messages", {
    query: {
      keywords: q.keywords,
      hasAttachment: q.hasAttachment,
      scheduleOnly: q.scheduleOnly,
      cursor: q.cursor,
      limit: 20,
    },
  });
/** C-01 붙여넣은 본문 */
export const createTextSource = (body: {
  sourceType: "MAIL_TEXT" | "NOTICE_TEXT";
  title: string;
  text: string;
  sender?: string;
}) => call<CreateSourceResponse>("POST", "/sources", { body });
/** C-01 원문 파일. 파일은 Main이 고르게 한다. 취소하면 null */
export async function createFileSource(kind: "MAIL" | "NOTICE"): Promise<CreateSourceResponse | null> {
  const r = await bridge().addSourceFile(kind);
  if ("canceled" in r) return null;
  return unwrap<CreateSourceResponse>(r);
}
export const importMail = (messageId: string, attachmentIds: string[] = []) =>
  call<ImportMailResponse>("POST", `/mail/messages/${seg(messageId)}/import`, { body: { attachmentIds } });

// G. 일정 수집·후보
export const importGoogleCalendar = (timeMin: string, timeMax: string) =>
  call<ImportResponse>("POST", "/calendar/imports/google", { body: { timeMin, timeMax } });
/** G-01 ICS 파일. 시간대가 없는 일정은 한국 시간으로 본다. 취소하면 null */
export async function importIcsFile(): Promise<IcsImportResponse | null> {
  const r = await bridge().importIcsFile(TIME_ZONE);
  if ("canceled" in r) return null;
  return unwrap<IcsImportResponse>(r);
}
export const importIcsUrl = (url: string) =>
  call<IcsImportResponse>("POST", "/calendar/imports/ics", { body: { url, defaultTimeZone: TIME_ZONE } });
export const importIcsAttachment = (sourceId: string, attachmentId: string) =>
  call<IcsImportResponse>("POST", "/calendar/imports/ics", {
    body: { sourceId, attachmentId, defaultTimeZone: TIME_ZONE },
  });
export const listCandidates = (q: {
  status?: CandidateStatus[];
  sourceId?: string;
  analysisId?: string;
  from?: string;
  to?: string;
  cursor?: string;
}) =>
  call<CandidateList>("GET", "/event-candidates", {
    query: {
      status: q.status?.join(","),
      sourceId: q.sourceId,
      analysisId: q.analysisId,
      from: q.from,
      to: q.to,
      cursor: q.cursor,
      limit: 100,
    },
  });
export const getCandidate = (candidateId: string) =>
  call<CandidateDetail>("GET", `/event-candidates/${seg(candidateId)}`);
export const updateCandidate = (candidateId: string, body: Record<string, unknown>) =>
  call<UpdateCandidateResponse>("PATCH", `/event-candidates/${seg(candidateId)}`, { body });
/** G-07 일정 후보 직접 만들기 */
export const createCandidate = (body: Record<string, unknown>) =>
  call<CandidateDetail>("POST", "/event-candidates", { body });
export const checkCandidates = (candidateIds: string[]) =>
  call<CheckResponse>("POST", "/event-candidates/checks", { body: { candidateIds } });

// D. 서류 준비·초안
export const listTemplates = () => call<{ items: TemplateItem[] }>("GET", "/templates");
export const checkPreparation = (
  analysisId: string,
  body: { templateId?: string; scope: { profileCategories: string[]; documentTypes: string[] } },
) => call<PreparationResponse>("POST", `/analyses/${seg(analysisId)}/preparation`, { body });
export const createDraft = (approvalId: string, operationId: string) =>
  call<CreateDraftResponse>("POST", "/drafts", { body: { approvalId, operationId } });
export const getDraft = (draftId: string, reveal = false) =>
  call<DraftDetail>("GET", `/drafts/${seg(draftId)}`, { query: { reveal } });
/** D-05. 저장 위치는 Main이 고른다. 취소하면 null */
export async function exportDraft(draftId: string, fileName: string): Promise<{ fileName: string } | null> {
  const r = await bridge().exportDraft(draftId, fileName);
  if ("canceled" in r) return null;
  return unwrap<{ fileName: string }>(r);
}

// I. 알림
export const listNotifications = (q: { status?: "UNREAD" | "READ"; limit?: number; cursor?: string } = {}) =>
  call<NotificationList>("GET", "/notifications", {
    query: { status: q.status, limit: q.limit ?? 20, cursor: q.cursor },
  });
export const updateNotification = (notificationId: string, status: "UNREAD" | "READ") =>
  call<UpdateNotificationResponse>("PATCH", `/notifications/${seg(notificationId)}`, { body: { status } });

// E. 승인 (신뢰 화면에서만 부른다)
export const createApproval = (body: {
  actionType: "DOCUMENT_DRAFT" | "CALENDAR_CREATE" | "CALENDAR_UPDATE" | "CALENDAR_DELETE";
  purpose: string;
  analysisId?: string | null;
  target: Record<string, unknown>;
}) => call<ApprovalResponse>("POST", "/approvals", { body });
export const decideApproval = (approvalId: string, decision: "APPROVE" | "REJECT", scopeHash: string) =>
  call<DecisionResponse>("POST", `/approvals/${seg(approvalId)}/decision`, { body: { decision, scopeHash } });

// H. 일정
export const listEvents = (start: string, end: string, cursor?: string) =>
  call<EventList>("GET", "/calendar/events", { query: { start, end, cursor, limit: 100 } });
export const createEvents = (approvalId: string, operationId: string) =>
  call<CreateEventsResponse>("POST", "/calendar/events", { body: { approvalId, operationId } });
export const updateEvent = (eventId: string, approvalId: string, operationId: string) =>
  call<UpdateEventResponse>("PATCH", `/calendar/events/${seg(eventId)}`, { body: { approvalId, operationId } });
/**
 * 일정 하나를 ID로 찾는다. 하나만 읽는 API가 없어 H-02를 around 앞뒤 이틀, 없으면 반년씩 넓혀 찾는다.
 * 변경·취소 후보로 승인을 만들 때 대상 일정의 지금 버전이 필요하다.
 */
export async function findEvent(eventId: string, around: string | null): Promise<EventItem | null> {
  const day = 24 * 60 * 60 * 1000;
  const base = around === null ? Date.now() : Date.parse(around.length === 10 ? `${around}T00:00:00+09:00` : around);
  for (const span of [2 * day, 182 * day]) {
    let cursor: string | undefined;
    do {
      const r = await listEvents(new Date(base - span).toISOString(), new Date(base + span).toISOString(), cursor);
      const hit = r.items.find((e) => e.eventId === eventId);
      if (hit !== undefined) return hit;
      cursor = r.nextCursor ?? undefined;
    } while (cursor !== undefined);
  }
  return null;
}
export const deleteEvent = (eventId: string, approvalId: string, operationId: string) =>
  call<unknown>("DELETE", `/calendar/events/${seg(eventId)}`, { body: { approvalId, operationId } });

// I. 기록
export const listAuditLogs = (q: { result?: "FAILED" | "BLOCKED"; from?: string; cursor?: string; limit?: number }) =>
  call<AuditLogList>("GET", "/audit-logs", {
    query: { result: q.result, from: q.from, cursor: q.cursor, limit: q.limit ?? 20 },
  });
