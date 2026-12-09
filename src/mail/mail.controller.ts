import { Controller, Get, Inject, Query } from "@nestjs/common";
import { SearchMailQuery } from "./dto/search-mail.query.js";
import { MailService } from "./mail.service.js";
import type { MailListResponse } from "./responses.js";

@Controller()
export class MailController {
  constructor(@Inject(MailService) private readonly mail: MailService) {}

  /** F-05 메일 검색. 사용자가 검색 버튼을 눌렀을 때만 부른다. */
  @Get("mail/messages")
  search(@Query() q: SearchMailQuery): Promise<MailListResponse> {
    return this.mail.search(q);
  }
}
