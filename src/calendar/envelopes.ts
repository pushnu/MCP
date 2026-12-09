/**
 * 일정·일정 후보의 암호화 봉투. 수집(C-04, G-01, G-02), 후보(G-03~G-06), 일정(H-01~H-04)이 함께 쓴다.
 * AAD = "표|public_id|revision|payload"
 */

/** calendar_events.payload_ciphertext */
export interface EventEnvelope {
  title: string;
  location: string | null;
  description: string | null;
}

export const eventAad = (publicId: string, revision: number): string =>
  `calendar_events|${publicId}|${revision}|payload`;

export interface Evidence {
  blockId: string;
  quote: string;
}

/** event_candidates.payload_ciphertext. excludeReason은 G-05가 쓰고 응답에는 내보내지 않는다. */
export interface CandidateEnvelope {
  title: string;
  location: string | null;
  description: string | null;
  evidence: Evidence[];
  externalUid: string | null;
  excludeReason: string | null;
}

export const candidateAad = (publicId: string, revision: number): string =>
  `event_candidates|${publicId}|${revision}|payload`;

/** 짝 찾기용 제목 정규화: NFC, 소문자, 공백 제거 */
export const normalizeTitle = (title: string): string => title.normalize("NFC").toLowerCase().replace(/\s+/g, "");

/**
 * event_candidates.last_check_ciphertext: 마지막 충돌·중복 검사(G-06) 결과.
 * 제목은 넣지 않는다. 상세 조회(G-04)는 현재 일정·후보에서 제목을 읽는다.
 */
export interface LastCheckEnvelope {
  verdict: "OK" | "DUPLICATE" | "NEEDS_CONFIRMATION" | "CONFLICT";
  /** 초 단위 UTC */
  checkedAt: number;
  calendarRevision: number;
  candidateRevision: number;
  duplicates: { eventId: string | null; candidateId: string | null; reason: string }[];
  conflicts: { eventId: string | null; candidateId: string | null; overlapMinutes: number }[];
}

export const lastCheckAad = (publicId: string, revision: number): string =>
  `event_candidates|${publicId}|${revision}|last_check`;

/**
 * calendar_event_revisions.previous_state_ciphertext: 바뀌기 전(또는 지우기 전) 일정 전체 (H-03·H-04).
 * AAD = "calendar_event_revisions|일정 public_id|그때 revision|previous_state"
 */
export interface EventRevisionEnvelope {
  title: string;
  location: string | null;
  description: string | null;
  kind: string;
  startUtc: number;
  endUtc: number;
  timeZone: string;
  allDayStartOn: string | null;
  allDayEndOn: string | null;
}

export const eventRevisionAad = (publicId: string, revision: number): string =>
  `calendar_event_revisions|${publicId}|${revision}|previous_state`;
