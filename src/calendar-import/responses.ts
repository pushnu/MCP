export interface ImportResponse {
  importId: string;
  origin: "ICS_FILE" | "ICS_URL" | "MAIL_ATTACHMENT" | "GOOGLE_CALENDAR";
  sourceId: string;
  totalEvents: number;
  createdCandidates: number;
  updatedCandidates: number;
  skippedDuplicates: number;
  cancelledEvents: number;
  candidateIds: string[];
  errors: { uid: string; reason: string }[];
  createdAt: string;
}
