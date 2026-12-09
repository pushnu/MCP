import { Module } from "@nestjs/common";
import { ConnectorController } from "./connector.controller.js";
import { ConnectorRepository } from "./connector.repository.js";
import { ConnectorService } from "./connector.service.js";
import { FetchGoogleApi } from "./fetch-google-api.js";
import { FetchGoogleAuthApi } from "./fetch-google-auth.api.js";
import { GoogleAccess } from "./google-access.js";
import { GoogleApi } from "./google-api.js";
import { GoogleAuthApi } from "./google-auth.api.js";
import { GoogleCallbackController } from "./google-callback.controller.js";
import { GOOGLE_OAUTH_CLIENT, googleOAuthClientFromEnv } from "./google-oauth.config.js";
import { GoogleOAuthService } from "./google-oauth.service.js";
import { OAuthStateStore } from "./oauth-state.store.js";

@Module({
  controllers: [ConnectorController, GoogleCallbackController],
  providers: [
    { provide: GOOGLE_OAUTH_CLIENT, useFactory: () => googleOAuthClientFromEnv() },
    { provide: GoogleAuthApi, useClass: FetchGoogleAuthApi },
    { provide: GoogleApi, useClass: FetchGoogleApi },
    ConnectorRepository,
    ConnectorService,
    OAuthStateStore,
    GoogleOAuthService,
    GoogleAccess,
  ],
  exports: [ConnectorService, GoogleAccess, GoogleApi],
})
export class ConnectorModule {}
