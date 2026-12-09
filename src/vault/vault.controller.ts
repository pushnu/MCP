import { Body, Controller, HttpCode, Inject, Post, Query } from "@nestjs/common";
import { AllowLocked } from "../common/access.js";
import { SetupVaultDto } from "./dto/setup-vault.dto.js";
import { LockVaultBody } from "./dto/lock-vault.body.js";
import { UnlockVaultDto } from "./dto/unlock-vault.dto.js";
import { VaultQuery } from "./dto/vault.query.js";
import type { LockVaultResponse, SetupVaultResponse, UnlockVaultResponse } from "./responses.js";
import { VaultService } from "./vault.service.js";

@Controller()
export class VaultController {
  constructor(@Inject(VaultService) private readonly vault: VaultService) {}

  /** A-02 보관함 최초 설정 */
  @Post("vault/setup")
  @AllowLocked()
  setup(@Body() dto: SetupVaultDto, @Query() _query: VaultQuery): Promise<SetupVaultResponse> {
    return this.vault.setup(dto.password, dto.passwordConfirm);
  }

  /** A-03 보관함 잠금 해제 */
  @Post("vault/unlock")
  @AllowLocked()
  @HttpCode(200)
  unlock(@Body() dto: UnlockVaultDto, @Query() _query: VaultQuery): Promise<UnlockVaultResponse> {
    return this.vault.unlock(dto.password, dto.autoLockMinutes ?? DEFAULT_AUTO_LOCK_MINUTES);
  }

  /** A-04 보관함 잠금 */
  @Post("vault/lock")
  @AllowLocked()
  @HttpCode(200)
  lock(@Body() _body: LockVaultBody, @Query() _query: VaultQuery): Promise<LockVaultResponse> {
    return this.vault.lock();
  }
}

/** A-03 명세: autoLockMinutes 기본 30 */
const DEFAULT_AUTO_LOCK_MINUTES = 30;
