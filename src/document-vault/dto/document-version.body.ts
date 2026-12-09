import { IsInt, Min } from "class-validator";

/** B-10·B-11 본문: 지금 화면이 본 현재 버전 */
export class DocumentVersionBody {
  @IsInt()
  @Min(1)
  currentVersion!: number;
}
