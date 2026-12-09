-- RObY DB 보충 제안 (2026-12-09, 팀 확인 전 초안)
-- 적용 대상: 002 까지 적용한 DB (user_version = 2)
-- 목적: 데스크톱 화면의 휴지통(B-10 옮기기, B-11 복원). 001·002 는 고치지 않고 열과 인덱스만 더한다.
--   * trashed_at: 휴지통으로 옮긴 시각(초 단위 UTC). NULL 이면 휴지통 밖이다.

PRAGMA foreign_keys = ON;
BEGIN IMMEDIATE;

ALTER TABLE documents ADD COLUMN trashed_at INTEGER;
CREATE INDEX ix_documents_trashed ON documents(trashed_at) WHERE trashed_at IS NOT NULL;

PRAGMA user_version = 3;
COMMIT;
