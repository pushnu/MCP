/** A-02 명세의 Response 표를 그대로 옮긴 타입 */
export interface SetupVaultResponse {
  vaultId: string;
  status: "UNLOCKED";
  recovery: {
    configured: boolean;
    message: string | null;
  };
  createdAt: string;
}

/** A-03 명세의 Response 표를 그대로 옮긴 타입 */
export interface UnlockVaultResponse {
  status: "UNLOCKED";
  unlockedAt: string;
  autoLockAt: string;
}
