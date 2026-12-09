import { IsString } from "class-validator";

/** B-04 multipart의 글자 칸. 파일(files)은 FilesInterceptor가 따로 받는다. */
export class CreateDocumentsBody {
  /** files와 같은 순서의 DocumentMetadataDto 배열 JSON */
  @IsString()
  metadata!: string;
}
