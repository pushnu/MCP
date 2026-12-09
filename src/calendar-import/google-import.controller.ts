import { Body, Controller, HttpCode, Inject, Post, Query } from "@nestjs/common";
import { ImportGoogleDto } from "./dto/import-google.dto.js";
import { ImportNoQuery } from "./dto/no-query.js";
import { GoogleImportService } from "./google-import.service.js";
import type { ImportResponse } from "./responses.js";

@Controller()
export class GoogleImportController {
  constructor(@Inject(GoogleImportService) private readonly google: GoogleImportService) {}

  /** G-02 Google 일정 수집(calendar.readonly) */
  @Post("calendar/imports/google")
  @HttpCode(201)
  import(
    @Body() dto: ImportGoogleDto,
    @Query() _query: ImportNoQuery,
  ): Promise<ImportResponse & { calendarId: string }> {
    return this.google.import(dto);
  }
}
