import type { CandidateKind, CandidateStatus } from "./dto/find-candidates.query.js";

export interface CandidateOrigin {
  type: "ANALYSIS" | "ICS" | "GOOGLE_CALENDAR";
  sourceId: string | null;
  analysisId: string | null;
  importId: string | null;
}

export interface CandidateItemResponse {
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
  origin: CandidateOrigin;
  relatedEventId: string | null;
  registeredEventId: string | null;
  lastCheck: { verdict: string; checkedAt: string } | null;
  createdAt: string;
}

export interface CandidateListResponse {
  items: CandidateItemResponse[];
  nextCursor: string | null;
}
