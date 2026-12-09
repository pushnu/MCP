import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor, FilesInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { DocumentVaultService } from "./document-vault.service.js";
import { AddVersionDto } from "./dto/add-version.dto.js";
import { CreateDocumentsBody } from "./dto/create-documents.body.js";
import { DeleteDocumentQuery } from "./dto/delete-document.query.js";
import { DocumentVaultBody } from "./dto/document-vault.body.js";
import { DocumentVaultQuery } from "./dto/document-vault.query.js";
import { FindDocumentsQuery } from "./dto/find-documents.query.js";
import { GetDocumentQuery } from "./dto/get-document.query.js";
import type {
  AddVersionResponse,
  CreateDocumentsResponse,
  DeleteDocumentResponse,
  DocumentDetailResponse,
  DocumentListResponse,
} from "./responses.js";

/** 한 번에 받는 파일 수와 파일당 크기 */
const MAX_FILES = 10;
const MAX_FILE_BYTES = 20 * 1024 * 1024;

@Controller()
export class DocumentVaultController {
  constructor(@Inject(DocumentVaultService) private readonly documents: DocumentVaultService) {}

  /** B-05 보관 문서 목록 조회 */
  @Get("vault/documents")
  find(@Query() q: FindDocumentsQuery): DocumentListResponse {
    return this.documents.find(q);
  }

  /** B-06 보관 문서 상세 조회 */
  @Get("vault/documents/:documentId")
  get(@Param("documentId") documentId: string, @Query() q: GetDocumentQuery): DocumentDetailResponse {
    return this.documents.get(documentId, q.verify);
  }

  /** B-04 개인정보 파일 일괄 등록 (암호화). 모두 성공이면 201, 하나라도 실패면 207 */
  @Post("vault/documents")
  @UseInterceptors(
    // storage를 주지 않으면 메모리에 둔다. 디스크 임시 파일을 만들지 않는다.
    FilesInterceptor("files", MAX_FILES, { limits: { fileSize: MAX_FILE_BYTES, fields: 5, fieldSize: 1024 * 1024 } }),
  )
  create(
    @UploadedFiles() files: Express.Multer.File[] | undefined,
    @Body() body: CreateDocumentsBody,
    @Query() _query: DocumentVaultQuery,
    @Res({ passthrough: true }) res: Response,
  ): CreateDocumentsResponse {
    const list = files ?? [];
    const metadata = this.documents.parseMetadata(body.metadata, list.length);
    const result = this.documents.createMany(list, metadata);
    res.status(result.failedCount > 0 ? 207 : 201);
    return result;
  }

  /** B-07 보관 문서 새 버전 등록 */
  @Post("vault/documents/:documentId/versions")
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 5, fieldSize: 1024 } }),
  )
  addVersion(
    @Param("documentId") documentId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() dto: AddVersionDto,
    @Query() _query: DocumentVaultQuery,
  ): AddVersionResponse {
    return this.documents.addVersion(documentId, file, dto);
  }

  /** B-08 보관 문서 삭제 */
  @Delete("vault/documents/:documentId")
  remove(
    @Param("documentId") documentId: string,
    @Query() q: DeleteDocumentQuery,
    @Body() _body: DocumentVaultBody,
  ): DeleteDocumentResponse {
    return this.documents.remove(documentId, q.currentVersion);
  }
}
