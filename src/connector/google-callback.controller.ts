import { Controller, Get, Inject, Query, Res, UseFilters } from "@nestjs/common";
import type { Response } from "express";
import { AllowLocked, NoSession } from "../common/access.js";
import { validateInto } from "../common/validators.js";
import { CallbackHtmlFilter, sendCallbackHtml, SUCCESS_MESSAGE } from "./callback-html.filter.js";
import { GoogleCallbackQuery } from "./dto/google-callback.query.js";
import { GoogleOAuthService } from "./google-oauth.service.js";

@Controller()
@UseFilters(CallbackHtmlFilter)
export class GoogleCallbackController {
  constructor(@Inject(GoogleOAuthService) private readonly oauth: GoogleOAuthService) {}

  /**
   * F-02 Google 로그인 콜백. 브라우저가 부르므로 앱 세션이 없다(state·PKCE로 검증).
   * Google이 scope·authuser 등을 덧붙이므로 원본 쿼리에서 세 값만 골라 검증한다.
   */
  @Get("connectors/google/callback")
  @NoSession()
  @AllowLocked()
  async callback(@Query() raw: Record<string, unknown>, @Res() res: Response): Promise<void> {
    const pick = (key: string) => (typeof raw[key] === "string" ? { [key]: raw[key] } : {});
    const q = validateInto(GoogleCallbackQuery, { ...pick("code"), ...pick("state"), ...pick("error") });
    await this.oauth.finish(q);
    sendCallbackHtml(res, 200, SUCCESS_MESSAGE);
  }
}
