import { Body, Controller, Get, Inject, Param, Post, Query, Res, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { CreateSourceDto } from "./dto/create-source.dto.js";
import { SourceQuery } from "./dto/source.query.js";
import type { CreateSourceResponse, SourceDetailResponse } from "./responses.js";
import { SourceService } from "./source.service.js";

/** 출처 파일 하나의 최대 크기 (03 보완점의 임의 값) */
const MAX_SOURCE_FILE_BYTES = 5 * 1024 * 1024;

@Controller()
export class SourceController {
  constructor(@Inject(SourceService) private readonly sources: SourceService) {}

  /** C-02 출처 상세 조회 */
  @Get("sources/:sourceId")
  get(@Param("sourceId") sourceId: string, @Query() _query: SourceQuery): SourceDetailResponse {
    return this.sources.get(sourceId);
  }

  /** C-01 메일·공지 출처 등록. 새로 저장하면 201, 같은 본문이 있으면 200 */
  @Post("sources")
  @UseInterceptors(
    // 파일은 메모리에만 둔다. 글자 칸은 본문 최대 길이(한글 3바이트 × 10만 자)를 넘지 않게 한다.
    FileInterceptor("file", {
      limits: { fileSize: MAX_SOURCE_FILE_BYTES, files: 1, fields: 10, fieldSize: 400 * 1024 },
    }),
  )
  async create(
    @Body() dto: CreateSourceDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Query() _query: SourceQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CreateSourceResponse> {
    const result = await this.sources.create(dto, file);
    res.status(result.alreadyExists ? 200 : 201);
    return result;
  }
}
