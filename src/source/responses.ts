/** C-01 명세의 Response 표를 그대로 옮긴 타입 */
export interface CreateSourceResponse {
  sourceId: string;
  sourceType: string;
  title: string;
  blockCount: number;
  contentHash: string;
  alreadyExists: boolean;
  createdAt: string;
}
