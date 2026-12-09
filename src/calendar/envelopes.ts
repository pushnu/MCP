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
