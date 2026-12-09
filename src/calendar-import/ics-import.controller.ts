import { Body, Controller, HttpCode, Inject, Post, Query, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ImportIcsDto } from "./dto/import-ics.dto.js";
import { ImportNoQuery } from "./dto/no-query.js";
import { IcsImportService, MAX_ICS_BYTES } from "./ics-import.service.js";
import type { ImportResponse } from "./responses.js";

@Controller()
export class IcsImportController {
  constructor(@Inject(IcsImportService) private readonly ics: IcsImportService) {}

  /** G-01 ICS 일정 수집. 파일(multipart) 또는 url·메일 첨부(JSON) */
  @Post("calendar/imports/ics")
  @HttpCode(201)
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: MAX_ICS_BYTES, files: 1, fields: 10, fieldSize: 4096 } }),
  )
  import(
    @Body() dto: ImportIcsDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Query() _query: ImportNoQuery,
  ): Promise<ImportResponse> {
    return this.ics.import({ dto, file });
  }
}
