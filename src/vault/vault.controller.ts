import { Body, Controller, Inject, Post, Query } from "@nestjs/common";
import { AllowLocked } from "../common/access.js";
import { SetupVaultDto } from "./dto/setup-vault.dto.js";
import { SetupVaultQuery } from "./dto/setup-vault.query.js";
import type { SetupVaultResponse } from "./responses.js";
import { VaultService } from "./vault.service.js";

@Controller()
export class VaultController {
  constructor(@Inject(VaultService) private readonly vault: VaultService) {}

  /** A-02 보관함 최초 설정 */
  @Post("vault/setup")
  @AllowLocked()
  setup(@Body() dto: SetupVaultDto, @Query() _query: SetupVaultQuery): Promise<SetupVaultResponse> {
    return this.vault.setup(dto.password, dto.passwordConfirm);
  }
}
