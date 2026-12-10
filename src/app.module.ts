import { DynamicModule, Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { OllamaModule } from "./ai-ollama/ollama.module.js";
import { AnalysisModule } from "./analysis/analysis.module.js";
import { ApprovalModule } from "./approval/approval.module.js";
import { AuditModule } from "./audit/audit.module.js";
import { AppSessionGuard, VaultUnlockedGuard } from "./common/access.js";
import { CalendarModule } from "./calendar/calendar.module.js";
import { CalendarImportModule } from "./calendar-import/calendar-import.module.js";
import { ConnectorModule } from "./connector/connector.module.js";
import { CoreModule, type CoreOptions } from "./core/core.module.js";
import { DocumentModule } from "./document/document.module.js";
import { DocumentVaultModule } from "./document-vault/document-vault.module.js";
import { MailModule } from "./mail/mail.module.js";
import { NotificationModule } from "./notification/notification.module.js";
import { ProfileModule } from "./profile/profile.module.js";
import { SourceModule } from "./source/source.module.js";
import { SystemModule } from "./system/system.module.js";
import { VaultModule } from "./vault/vault.module.js";

@Module({})
export class AppModule {
  static forRoot(options: CoreOptions): DynamicModule {
    return {
      module: AppModule,
      imports: [
        CoreModule.forRoot(options),
        AuditModule,
        ApprovalModule,
        NotificationModule,
        // 기능 모듈은 이 아래에 한 줄씩 더한다.
        SystemModule,
        VaultModule,
        ProfileModule,
        DocumentVaultModule,
        SourceModule,
        AnalysisModule,
        DocumentModule,
        CalendarModule,
        ConnectorModule,
        MailModule,
        CalendarImportModule,
        OllamaModule.fromEnv(),
      ],
      providers: [
        // 순서가 중요하다: 401(세션)이 423(잠금)보다 먼저 나와야 한다.
        { provide: APP_GUARD, useClass: AppSessionGuard },
        { provide: APP_GUARD, useClass: VaultUnlockedGuard },
      ],
    };
  }
}
