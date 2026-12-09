import { Body, Controller, Get, Inject, Param, Post, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { ImportMailDto } from "./dto/import-mail.dto.js";
import { MailNoQuery } from "./dto/no-query.js";
import { SearchMailQuery } from "./dto/search-mail.query.js";
import { MailService } from "./mail.service.js";
import type { ImportMailResponse, MailListResponse } from "./responses.js";

@Controller()
export class MailController {
  constructor(@Inject(MailService) private readonly mail: MailService) {}

  /** F-05 메일 검색. 사용자가 검색 버튼을 눌렀을 때만 부른다. */
  @Get("mail/messages")
  search(@Query() q: SearchMailQuery): Promise<MailListResponse> {
    return this.mail.search(q);
  }

  /** F-06 메일 가져오기. 새로 만들면 201, 이미 가져온 메일이면 200(alreadyExists=true) */
  @Post("mail/messages/:messageId/import")
  async import(
    @Param("messageId") messageId: string,
    @Body() dto: ImportMailDto,
    @Query() _query: MailNoQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ImportMailResponse> {
    const { created, body } = await this.mail.import(messageId, dto.attachmentIds ?? []);
    res.status(created ? 201 : 200);
    return body;
  }
}
